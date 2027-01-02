//! Test transfers use a saved, verified beneficiary. Raw details never go in a
//! schedule. Amounts are local minor units and USDC cents respectively.
mod asks;
mod book;
mod cash;
mod days;
mod dollars;
mod gives;
mod guests;
mod incoming;
mod may;
mod monthly;
pub(crate) mod orders;
mod ours;
mod rail;
pub(crate) use rail::{rupiah, switched_off};
mod rate;
mod refund;
mod share;
mod spends;
pub use spends::Spends;
mod shop;
mod staff;
mod till;
mod wire;
use crate::{
    automations::{Deps, new_payee},
    cards::core::text,
    door::Ctx,
    errors::Refusal,
    partner::refuse,
    spaces::space::{in_tx, pg, with},
    transfers::{
        calendar::{Cadence, occurrence_start},
        ports::assert_security_lock_open,
        step_up,
    },
};
use service_kit::{edge::Principal, json::Json, time::Instant};
pub use wire::Bank;
use wire::field;
const DAY: i64 = 86400000;
fn unavailable() -> Refusal {
    refuse(
        "bank.partner_unavailable",
        "The test bank couldn’t confirm this. Check the original transfer before trying again.",
    )
}
fn short_of_money(free: service_kit::money::Amount) -> Refusal {
    let cents = free.scaled() / orders::CENT;
    refuse(
        "bank.partner_insufficient_funds",
        format!(
            "You have ${}.{:02} free. Nothing was sent.",
            cents / 100,
            cents % 100
        ),
    )
}
fn invalid() -> Refusal {
    refuse(
        "bank.validation_failed",
        "Check the account, name, amount and date. No new transfer was started.",
    )
}
fn positive(s: &str) -> Result<i64, Refusal> {
    s.parse::<i64>()
        .ok()
        .filter(|v| *v > 0 && *v <= 999999999999 && v.to_string() == s)
        .ok_or_else(invalid)
}
pub(super) fn may_pay(d: &Deps<'_>, user: &str) -> Result<(), Refusal> {
    if step_up::enforced(d.t) {
        return Err(unavailable());
    }
    assert_security_lock_open(d.t.w.lock.as_ref(), user, "a bank payment")?;
    crate::transfers::moves::assert_can_send(d.t, user)?;
    crate::kyc_gates::assert_capability_active(
        d.t.w.kyc_gates.as_deref(),
        user,
        crate::kyc_gates::transfer_capability_for_asset("USDC"),
        "a bank payment",
    )?;
    // Last, and no refusal for good: what is signed waits, and is paid or comes back by itself.
    crate::partner::custody::assert_posting_enabled(
        d.t.custody.freeze,
        d.store(),
        "bank_payment",
        false,
    )
}

impl Bank {
    fn verify(&self, d: &Deps<'_>, user: &str, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
        let value = |k| text(&ctx.input, k);
        let receipt = self.ask(Json::obj([
            ("op", Json::str("verify")),
            ("country", Json::str(value("country"))),
            ("bank", Json::str(value("bank"))),
            ("account", Json::str(value("account"))),
            ("name", Json::str(value("name"))),
        ]))?;
        let matched = field(&receipt, "match")?;
        if matched != "exact" {
            return Ok(Json::obj([
                ("match", Json::str(matched)),
                ("id", Json::Null),
            ]));
        }
        let token = field(&receipt, "token")?;
        let name = field(&receipt, "name")?;
        let country = field(&receipt, "country")?;
        let tail = field(&receipt, "tail")?;
        let currency = field(&receipt, "currency")?;
        if country != value("country") {
            return Err(invalid());
        }
        let id = with(d.store(), |c| {
            let row=c.query_opt("INSERT INTO bank.test_payees(id,user_id,token,name,country,tail,currency)
          VALUES($1::text::uuid,$2,$3,$4,$5,$6,$7) ON CONFLICT(user_id,token) DO UPDATE SET name=excluded.name
          WHERE test_payees.name=excluded.name AND test_payees.country=excluded.country AND test_payees.tail=excluded.tail AND test_payees.currency=excluded.currency RETURNING id::text",
          &[&value("id"),&user,&token,&name,&country,&tail,&currency]).map_err(|e|pg(&e))?.ok_or_else(invalid)?;
            Ok(row.get::<_, String>(0))
        })?;
        Ok(Json::obj([
            ("match", Json::str(matched)),
            ("id", Json::str(id)),
        ]))
    }
    fn directory(&self) -> Result<Json, Refusal> {
        let response = self.ask(Json::obj([("op", Json::str("directory"))]))?;
        match response.get("accounts") {
            Some(accounts @ Json::Array(_)) => Ok(accounts.clone()),
            _ => Err(unavailable()),
        }
    }

    // Ask before the plan lock or transaction. An unavailable rail can still
    // return an unsent reservation, but it cannot start a new debit.
    pub(super) fn ready(d: &Deps<'_>) -> Result<(), Refusal> {
        d.transfer_bank
            .ok_or_else(unavailable)?
            .directory()
            .map(|_| ())
    }

    /// Every plan, order and invoice names a saved payee, and every arrival a receiving account. A shop whose code was only read is none.
    fn stored(d: &Deps<'_>, user: &str) -> Result<bool, Refusal> {
        with(d.store(), |c| {
            c.query_opt(
                "SELECT 1 FROM bank.test_payees p WHERE p.user_id=$1 AND (NOT p.shop OR EXISTS (SELECT 1 FROM bank.bank_plans b WHERE b.user_id=$1 AND b.payee=p.id))
                 UNION ALL SELECT 1 FROM bank.receiving_accounts WHERE user_id=$1 LIMIT 1",
                &[&user],
            )
            .map_err(|e| pg(&e))
        })
        .map(|row| row.is_some())
    }
    /// Somebody new reads a shop's code or a bill and its price before their first dollars are here, and pays it from their own wallet. Nothing of that
    /// touches Spending.
    fn needs_no_spending(d: &Deps<'_>, user: &str, ctx: &Ctx<'_>) -> Result<bool, Refusal> {
        match ctx.call.path {
            "bankPay.shop" | "bankPay.shopCodes" | "bankPay.shopsOpen" | "bankPay.shopOffers" => Ok(true),
            "bankPay.schedule" => Ok(text(&ctx.input, "from") == "wallet"),
            "bankPay.orders" | "bankPay.home" | "bankPay.save" | "bankPay.quote" | "bankPay.cancel"
                if d.w.spends.is_some() =>
            {
                Ok(true)
            }
            // Of one they paid from their own wallet.
            "bankPay.shopElsewhere" => with(d.store(), |c| {
                c.query_opt(
                    "SELECT 1 FROM bank.shop_payments WHERE user_id=$1 AND offer IS NOT NULL LIMIT 1",
                    &[&user],
                )
                .map_err(|e| pg(&e))
            })
            .map(|row| row.is_some()),
            "bankPay.quote" => with(d.store(), |c| {
                c.query_opt(
                    "SELECT 1 FROM bank.test_payees WHERE id=$1::text::uuid AND user_id=$2 AND shop",
                    &[&text(&ctx.input, "payee"), &user],
                )
                .map_err(|e| pg(&e))
            })
            .map(|row| row.is_some()),
            _ => Ok(false),
        }
    }
    /// Somebody without Spending has no bank payments. That is an answer, not a bank that is away.
    fn nothing() -> Json {
        let none = || Json::Array(Vec::new());
        Json::obj([
            ("directory", none()),
            ("payees", none()),
            ("invoices", none()),
            ("orders", none()),
            ("receiving", Json::Null),
        ])
    }
    /// A bill that waits for its dollars from Spending or has them already (one out of the wallet has no such row), or one that comes out of it every month.
    fn spending_still_pays(d: &Deps<'_>, user: &str) -> Result<bool, Refusal> {
        with(d.store(), |c| {
            c.query_one(
                "SELECT EXISTS (SELECT 1 FROM bank.dated_bills WHERE user_id=$1 AND stage IN ('waiting','reserved','cancelling'))
                 OR EXISTS (SELECT 1 FROM bank.bank_plans
                   WHERE user_id=$1 AND monthly_zone IS NOT NULL AND NOT monthly_stopped)",
                &[&user],
            )
            .map_err(|e| pg(&e))
            .map(|row| row.get(0))
        })
    }
    fn home(d: &Deps<'_>, user: &str) -> Result<Json, Refusal> {
        let directory = d.transfer_bank.and_then(|bank| bank.directory().ok());
        let online = directory.is_some();
        // Their dollars lie in their own wallet and nothing is left in Spending, or nothing of theirs ever came there: only the wallet can pay.
        // Whoever still has dollars there, or a bill that waits for them, goes on paying from there too.
        let only_wallet = (d.w.own_moves.at_home
            && d.w.spends.is_some()
            && d.t.custody.rests_nothing_of(user)
            && !Self::spending_still_pays(d, user)?)
            || (d.t.custody.bank_for(user).is_none() && d.t.custody.is_new(user));
        let saved = with(d.store(), |c| {
            c.query("SELECT id::text,name,country,tail,currency FROM bank.test_payees WHERE user_id=$1 AND NOT shop ORDER BY name,id",&[&user]).map_err(|e|pg(&e))
        })?;
        // The last accepted invoice per verified name is independent of due day and the recent-orders window.
        let heads = with(d.store(), |c| {
            c.query("SELECT i.plan::text,p.payee::text FROM bank.received_invoices i JOIN bank.bank_plans p ON p.id=i.plan AND p.user_id=i.user_id
             WHERE i.user_id=$1 AND NOT EXISTS (SELECT 1 FROM bank.received_invoices n WHERE n.user_id=i.user_id AND n.name=i.name AND n.previous=i.plan::text)",&[&user]).map_err(|e|pg(&e))
        })?;
        let invoices = Json::Array(
            heads
                .iter()
                .map(|r| {
                    Json::obj([
                        ("plan", Json::str(r.get::<_, String>(0))),
                        ("payee", Json::str(r.get::<_, String>(1))),
                    ])
                })
                .collect(),
        );
        let payees = Json::Array(
            saved
                .iter()
                .map(|r| {
                    let col = |i: usize| Json::str(r.get::<_, String>(i));
                    Json::obj([
                        ("id", col(0)),
                        ("name", col(1)),
                        ("country", col(2)),
                        ("tail", col(3)),
                        ("currency", col(4)),
                    ])
                })
                .collect(),
        );
        Ok(Json::obj([
            ("unavailable", Json::Bool(directory.is_none())),
            (
                "directory",
                directory.unwrap_or_else(|| Json::Array(Vec::new())),
            ),
            ("payees", payees),
            ("invoices", invoices),
            ("orders", orders::list(d, user)?),
            ("receiving", incoming::view(d, user)?),
            (
                "monthlyBills",
                Json::Bool(online && d.monthly_bills && !only_wallet),
            ),
            ("onlyWallet", Json::Bool(only_wallet)),
        ]))
    }
    fn price(
        &self,
        d: &Deps<'_>,
        user: &str,
        payee: &str,
        minor: &str,
        plan: Option<&str>,
        code: &str,
    ) -> Result<Json, Refusal> {
        let local = positive(minor)?;
        let row=with(d.store(),|c|c.query_opt("SELECT token,currency,shop FROM bank.test_payees WHERE id=$1::text::uuid AND user_id=$2",&[&payee,&user]).map_err(|e|pg(&e)))?.ok_or_else(invalid)?;
        let token: String = row.get(0);
        let currency: String = row.get(1);
        let charge = self.ask(Json::obj([
            ("op", Json::str("quote")),
            ("token", Json::str(&token)),
            ("minor", Json::str(minor)),
        ]))?;
        if field(&charge, "token")? != token
            || field(&charge, "currency")? != currency
            || field(&charge, "minor")? != minor
            || field(&charge, "fee")? != "0"
        {
            return Err(invalid());
        }
        let cost = positive(field(&charge, "debit")?)?;
        let per_dollar = field(&charge, "perDollar")?;
        let at_shop: bool = row.get(2);
        // Their own dollars go straight to this partner, and only from somebody whom it knows.
        let is_guests = rail::of_guests(&charge);
        let unknown = is_guests && (d.w.spends.is_none() || !self.knows(d, user)?);
        let mut unfair = false;
        let ours = if at_shop {
            let rate = positive(per_dollar)?;
            let market = self.market_rate(d, rate, (cost, local))?;
            unfair = !market.is_some_and(|(_, agrees)| agrees);
            // The guest's two percent are counted from the better of the two rates, so a partner can't hide a part in its own.
            let best = market.map_or(0, |(rate, _)| rate).max(rate * 100);
            // Each partner has to say that we may keep a part. Until it does, a guest pays what it asks.
            // Nothing of dollars that never come to us can be ours.
            let may = !is_guests && field(&charge, "margin").is_ok_and(|says| says == "allowed");
            Some(ours::of(d, user, (cost, local, best), plan, may)?)
        } else {
            None
        };
        let cents = cost + ours.as_ref().map_or(0, |ours| ours.cents);
        let now = d.now();
        let wait = new_payee::preview(
            d,
            user,
            &token,
            service_kit::money::Amount::from_scaled(i128::from(cents) * orders::CENT),
            now,
        )?;
        let room = match d.t.custody.bank_for(user) {
            Some(bank) => bank.room(user, now)?,
            None => d.t.custody.before_first(user, now)?,
        };
        let mut preview = Json::obj([
            ("atMs", Json::str(now.0.to_string())),
            ("perDollar", Json::str(per_dollar)),
            (
                "dayLeft",
                Json::str(service_kit::money::format_amount(room.bills)),
            ),
            (
                "nowLeft",
                Json::str(service_kit::money::format_amount(room.day)),
            ),
        ]);
        let missing = i128::from(cents) - room.free.scaled() / orders::CENT;
        if missing > 0
            && let Json::Object(fields) = &mut preview
        {
            fields.push(("missing".to_owned(), Json::str(missing.to_string())));
        }
        if let Some(at) = wait
            && let Json::Object(fields) = &mut preview
        {
            fields.push(("leavesMs".to_owned(), Json::str(at.0.to_string())));
        }
        if let Some(ours) = ours
            && let Json::Object(fields) = &mut preview
        {
            fields.push(("ours".to_owned(), Json::str(ours.cents.to_string())));
            let theirs = ours::theirs((cost, local), positive(per_dollar)?);
            fields.push(("theirs".to_owned(), Json::str(theirs.to_string())));
            if !code.is_empty()
                && !is_guests
                && let Some(back) = guests::quote(d, user, (code, local, cost))?
            {
                fields.push(("back".to_owned(), back));
            }
            if let Some(free) = ours.free {
                fields.push(("free".to_owned(), Json::str(free.to_string())));
            }
        }
        // A partner that takes dollars from a wallet names the one they go to.
        if d.w.spends.is_some()
            && let Ok(wallet) = field(&charge, "wallet")
            && let Json::Object(fields) = &mut preview
        {
            fields.push(("wallet".to_owned(), Json::str(wallet)));
        }
        if is_guests && let Json::Object(fields) = &mut preview {
            fields.push(("straight".to_owned(), Json::Bool(true)));
        }
        // Only a shop's partner says this: it has too few rupiah for it right now, or it doesn't answer others. Or nobody can confirm its rate.
        if (unfair
            || unknown
            || charge.get("enough") == Some(&Json::Bool(false))
            || (charge.get("enough").is_some() && rail::stopped(d)?))
            && let Json::Object(fields) = &mut preview
        {
            fields.push(("notNow".to_owned(), Json::Bool(true)));
            // Said with the price, so that nobody reads it only after they have pressed.
            if unfair {
                fields.push(("why".to_owned(), Json::str("rate")));
            } else if unknown {
                fields.push(("why".to_owned(), Json::str("guest")));
            }
        }
        Ok(Json::obj([
            ("preview", preview),
            ("payee", Json::str(payee)),
            ("minor", Json::str(minor)),
            ("currency", Json::str(currency)),
            ("debit", Json::str(cents.to_string())),
            ("fee", Json::str("0")),
        ]))
    }
    pub(crate) fn answer(d: &Deps<'_>, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
        let p = ctx
            .principal
            .filter(|p| p.kid.is_none() && p.sub_account.is_none() && !p.sid.is_empty())
            .ok_or_else(unavailable)?;
        let user = p.user_id.as_str();
        // A shop gets rupiah from the partner, so it needs no Spending of its own.
        let is_till = ctx.call.path.starts_with("bankPay.till");
        if !is_till
            && d.t.custody.bank_for(user).is_none()
            && !(d.t.custody.is_new(user) && Self::needs_no_spending(d, user, ctx)?)
        {
            if ctx.call.path == "bankPay.home"
                && d.t.custody.surely_none_for(user)
                && !Self::stored(d, user)?
            {
                return Ok(Self::nothing());
            }
            return Err(unavailable());
        }
        let v = |k| text(&ctx.input, k);
        // A cashier's link says itself which till it opens.
        if is_till
            && v("till") == "usd"
            && !matches!(ctx.call.path, "bankPay.tillEnter" | "bankPay.tillLeave")
        {
            return dollars::answer(d, p, ctx);
        }
        let bank = || d.transfer_bank.ok_or_else(unavailable);
        match ctx.call.path {
            "bankPay.receive" => {
                may_pay(d, user)?;
                incoming::open(bank()?, d, user)
            }
            "bankPay.home" => Self::home(d, user),
            "bankPay.orders" => orders::list(d, user),
            "bankPay.quote" => bank()?.price(d, user, v("payee"), v("minor"), None, v("shopCode")),
            "bankPay.save" => {
                may_pay(d, user)?;
                bank()?.verify(d, user, ctx)
            }
            "bankPay.shop" => bank()?.scan(d, user, v("code")),
            "bankPay.shopsOpen" => Ok(Json::obj([("open", Json::Bool(!rail::stopped(d)?))])),
            "bankPay.shopOffers" => guests::shops(d, user),
            "bankPay.shopElsewhere" => orders::elsewhere(bank()?, d, user, v("id")),
            "bankPay.shopCodes" => bank()?.samples(),
            "bankPay.tillEnter" => Self::till_enter(d, p, ctx),
            "bankPay.tillLeave" => Self::till_leave(d, p),
            "bankPay.tillAsks" => asks::waiting(d, p),
            _ if is_till => Self::at_till(d, p, ctx),
            "bankPay.schedule" if v("from") == "wallet" => {
                may_pay(d, user)?;
                orders::from_wallet(bank()?, d, user, ctx)
            }
            "bankPay.schedule" => {
                may_pay(d, user)?;
                bank()?.schedule(d, user, ctx)
            }
            "bankPay.cancel" => {
                super::dated::may_cancel(d, user)?;
                monthly::cancel(d.transfer_bank, d, user, ctx)
                    .unwrap_or_else(|| orders::cancel(d.transfer_bank, d, user, v("id")))
            }
            _ => Err(invalid()),
        }
    }
    /// Everything at a till in rupiah. Who may do it is asked before anything else (`may.rs`).
    fn at_till(d: &Deps<'_>, p: &Principal, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
        let at = staff::at(d, p, ctx.call.path, false)?;
        let bank = || d.transfer_bank.ok_or_else(unavailable);
        // Whoever freezes everything opens no code and gives nothing back, and neither does anybody at the till of a frozen owner.
        let may_move = || {
            may_pay(d, &p.user_id)?;
            if at.staff.is_some() {
                may_pay(d, &at.shop)?;
            }
            Ok(())
        };
        match ctx.call.path {
            "bankPay.till" => {
                may_move()?;
                bank()?.till(d, &at, ctx)
            }
            // Cash is no payment of ours, only a note of what somebody did with their own drawer. So a freeze doesn't stop it.
            "bankPay.tillDrawer" => Self::till_drawer(d, &at, ctx),
            "bankPay.tillCash" => Self::till_cash(d, &at, ctx),
            "bankPay.tillCount" => Self::till_count(d, &at, ctx),
            "bankPay.tillVoid" => bank()?.till_void(d, &at, ctx),
            "bankPay.tillSales" => bank()?.till_sales(d, &at),
            "bankPay.tillAsk" => Self::till_ask(d, &at, ctx),
            "bankPay.tillAskNo" => Self::till_ask_no(d, &at, ctx),
            "bankPay.tillRefund" => {
                if let Some(back) = Self::cash_back(d, &at, ctx)? {
                    return Ok(back);
                }
                may_move()?;
                bank()?.refund(d, &at, ctx)
            }
            "bankPay.tillClose" => bank()?.till_close(d, &at, ctx),
            "bankPay.tillDays" => bank()?.till_days(d, &at),
            "bankPay.tillBook" => Self::till_book(d, &at, ctx),
            "bankPay.tillFire" => Self::till_fire(d, &at, ctx),
            "bankPay.tillHire" => {
                may_move()?;
                Self::till_hire(d, &at.shop, ctx)
            }
            "bankPay.tillRole" => Self::till_role(d, &at.shop, ctx),
            "bankPay.tillLimits" => Self::till_limits(d, &at, ctx),
            "bankPay.tillShop" => {
                may_move()?;
                bank()?.till_shop(d, &at.shop, ctx)
            }
            "bankPay.tillGuests" => bank()?.till_guests(d, &at.shop),
            "bankPay.tillOffer" => bank()?.till_offer(d, &at.shop, ctx),
            _ => Err(invalid()),
        }
    }
    fn schedule(&self, d: &Deps<'_>, user: &str, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
        let v = |k| text(&ctx.input, k);
        let id = v("id");
        let payee = v("payee");
        let currency = v("currency");
        let minor = positive(v("minor"))?;
        let debit = positive(v("debit"))?;
        let ongoing = v("times") == "ongoing";
        let times = if ongoing { 1 } else { positive(v("times"))? };
        let zone = v("timeZone");
        let next = if ongoing {
            Some(positive_ms(v("nextMs"))?)
        } else {
            None
        };
        let source = v("source");
        if !matches!(source, "new" | "bill") || (source == "bill" && times != 1) {
            return Err(invalid());
        }
        let label = v("billLabel");
        let named = !label.is_empty();
        if named
            && (source != "bill"
                || label != label.trim()
                || label.chars().count() > 60
                || label.chars().any(char::is_control))
        {
            return Err(invalid());
        }
        super::dated::may_send(
            d,
            user,
            service_kit::money::Amount::from_scaled(i128::from(debit) * orders::CENT),
        )?;
        let reference = v("reference");
        let previous = v("previousInvoice");
        let invoice_day = v("invoiceDueDay");
        if !invoice_day.is_empty() && (reference.is_empty() || !invoice_day_valid(invoice_day)) {
            return Err(invalid());
        }
        if !invoice_reads(reference, previous)
            || (!reference.is_empty() && ((source != "new" && !named) || times != 1))
        {
            return Err(invalid());
        }
        // The plan records the owner's choice. Zero is outside the range of dates
        // and keeps a retry of "now" identical even after the clock has moved.
        let requested = match v("firstMs") {
            "now" if source == "new" && times == 1 => 0,
            date => positive_ms(date)?,
        };
        let cadence = Cadence::parse(v("cadence")).ok_or_else(invalid)?;
        if ongoing {
            if !d.monthly_bills
                || !named
                || cadence != Cadence::Monthly
                || currency != "USD"
                || minor != debit
                || zone.is_empty()
                || !reference.is_empty()
            {
                return Err(invalid());
            }
        } else if !zone.is_empty()
            || !v("nextMs").is_empty()
            || times > 12
            || matches!(cadence, Cadence::Daily)
            || (times == 1) != (cadence == Cadence::Once)
        {
            return Err(invalid());
        }
        crate::partner::door::fits_a_day(
            "USDC",
            service_kit::money::Amount::from_scaled(i128::from(debit) * orders::CENT),
        )?;
        let price = self.price(d, user, payee, v("minor"), Some(id), "")?;
        if field(&price, "debit")? != v("debit")
            || field(&price, "currency")? != currency
            || field(&price, "fee")? != v("fee")
        {
            return Err(invalid());
        }
        let part = |whose| {
            let preview = price.get("preview")?;
            field(preview, whose).ok()?.parse::<i64>().ok()
        };
        let (ours, theirs) = (part("ours").unwrap_or(0), part("theirs"));
        let at_shop = self.at_shop(d, user, ctx, &price)?;
        let now = d.now().0;
        // Only the order gets the actual time, set once by this bank.
        let first = if requested == 0 { now } else { requested };
        // A mandatory day-long wait on a large existing rent means
        // the bank cannot send it in this first day.
        let amount = service_kit::money::Amount::from_scaled(i128::from(debit) * orders::CENT);
        let delayed_rent = source == "bill"
            && !named
            && amount
                > service_kit::money::parse_amount(crate::partner::DAILY_SEND)
                    .map_err(Refusal::Other)?
            && price
                .get("preview")
                .and_then(|p| p.get("leavesMs"))
                .is_some();
        if first <= now + DAY
            && !delayed_rent
            && let Err(full) =
                d.t.custody
                    .bank_for(user)
                    .ok_or_else(unavailable)?
                    .fits_now(user, amount, d.now())
        {
            // Asked again for what is written already, it gets the answer to that. Otherwise nothing is written down.
            let written = with(d.store(), |c| {
                c.query_opt(
                    "SELECT 1 FROM bank.bank_plans WHERE id=$1::text::uuid AND user_id=$2",
                    &[&id, &user],
                )
                .map_err(|e| pg(&e))
            })?;
            if written.is_none() {
                return Err(full);
            }
        }
        let aside = at_shop.as_ref().is_some_and(|shop| !shop.known);
        let doubt = if aside {
            let rate = price.get("preview").ok_or_else(unavailable)?;
            self.fair_rate(d, field(rate, "perDollar")?, (debit - ours, minor))?;
            self.set_aside(d, id, v("shopCode"), v("minor"), None)?
                .doubt
        } else {
            orders::DOUBT_MS
        };
        let at_shop = at_shop.map(|shop| shop.once);
        let written = in_tx(d.store(), |tx| {
            if (now - 300000..=now + 366 * DAY).contains(&first) && (!named || first > now) {
                let created=tx.execute("INSERT INTO bank.bank_plans(id,user_id,payee,minor,debit,cadence,times,first_ms,source,bill_label) VALUES($1::text::uuid,$2,$3::text::uuid,$4,$5,$6,$7::bigint::smallint,$8,$9,NULLIF($10,'')) ON CONFLICT DO NOTHING",&[&id,&user,&payee,&minor,&debit,&cadence.name(),&times,&requested,&source,&label]).map_err(|e|pg(&e))?;
                if created == 1 {
                    if let Some(once) = at_shop {
                        shop::record(
                            tx,
                            id,
                            user,
                            (v("shopCode"), once),
                            (ours, theirs, doubt, false),
                        )?;
                        if !v("back").is_empty() {
                            let bill = (v("shopCode"), minor, debit - ours);
                            guests::claim(tx, (id, user), bill, v("back"), now)?;
                        }
                    }
                    if let Some(next) = next {
                        monthly::start(tx, id, zone, next)?;
                    }
                    // Do this only for a new instruction. Replaying an accepted
                    // payment must still return its receipt after the debit.
                    if source == "new" && (requested == 0 || orders::immediate(first, now)) {
                        let bank = d.t.custody.bank_for(user).ok_or_else(unavailable)?;
                        let free = bank
                            .free_now(&crate::partner::AccountRef::main(user, "USDC"), d.now())?;
                        if free < amount {
                            return Err(short_of_money(free));
                        }
                    }
                    if named {
                        let scope = format!("dated-bill:{user}:{first}");
                        tx.execute("SELECT pg_advisory_xact_lock(hashtext($1))", &[&scope])
                            .map_err(|e| pg(&e))?;
                        if tx.query_opt("SELECT 1 FROM bank.dated_bills WHERE user_id=$1 AND due_at=timestamptz 'epoch'+$2::bigint*interval '1 millisecond' AND lower(label)=lower($3) AND stage<>'cancelled' LIMIT 1",&[&user,&first,&label]).map_err(|e|pg(&e))?.is_some() {
                            return Err(refuse("bank.partner_move_conflict","Check the existing bill first."));
                        }
                    }
                    if !reference.is_empty() {
                        note_invoice(tx, (id, user, payee), (reference, previous, invoice_day))?;
                    }
                    // The caller owns the first attempt. Give it the same window as
                    // any later attempt before the timer may claim this payment.
                    let mut eligible = now.saturating_add(orders::RETRY_MS);
                    for n in 0..times {
                        let due = occurrence_start(Instant(first), cadence, n)
                            .ok_or_else(invalid)?
                            .0;
                        let confirmed = if n == 0 { v("previousPayment") } else { "" };
                        // One bill's code can't be paid twice, so two of them for the same amount are two bills.
                        let once = at_shop == Some(true);
                        let prior = same_again(tx, (user, payee, minor, due), confirmed, once)?;
                        let order_id = if n == 0 {
                            id.to_ascii_lowercase()
                        } else {
                            service_kit::approvals::random_uuid().map_err(|_| unavailable())?
                        };
                        // Claim the existing row before changing the driver. An in-progress
                        // bill finishes its row lock first. A paid bill cannot be redirected.
                        let changed=if source=="bill" && !named{
                          tx.execute("UPDATE bank.dated_bills SET bank_routed=true,told=false,rang=false,notice=NULL,wait_from=NULL,heard_at=NULL,second=false,sure=false,sure_at=NULL,sent_at=NULL,early=false,set_up_at=timestamptz 'epoch'+$5::bigint * interval '1 millisecond',
                              payee=(SELECT token FROM bank.test_payees WHERE user_id=$2 AND id=$6::text::uuid) WHERE id=$1::text::uuid AND user_id=$2 AND NOT bank_routed AND reviewed_ms IS NULL AND sent_at IS NULL
                              AND amount=($3::bigint::numeric/100) AND due_at=timestamptz 'epoch'+$4::bigint * interval '1 millisecond' AND stage IN ('waiting','reserved')",
                              &[&order_id,&user,&debit,&due,&now,&payee])
                        }else{
                          tx.execute("INSERT INTO bank.dated_bills(id,user_id,label,amount,due_at,stage,retry_at,bank_routed,payee,set_up_at)
                             SELECT $1::text::uuid,$2,COALESCE(NULLIF($7,''),name),$3::bigint::numeric/100,timestamptz 'epoch'+$4::bigint * interval '1 millisecond','waiting',now(),true,token,timestamptz 'epoch'+$6::bigint * interval '1 millisecond'
                             FROM bank.test_payees WHERE user_id=$2 AND id=$5::text::uuid ON CONFLICT DO NOTHING",
                             &[&order_id,&user,&debit,&due,&payee,&now,&label])
                        }.map_err(|e|pg(&e))?;
                        if changed != 1 {
                            return Err(invalid());
                        }
                        tx.execute("INSERT INTO bank.bank_orders(id,plan,occurrence,due_ms,retry_ms,repeated_from) VALUES($1::text::uuid,$2::text::uuid,$3::bigint::smallint,$4,$5,$6::text::uuid)",&[&order_id,&id,&n,&due,&eligible,&prior]).map_err(|e|pg(&e))?;
                        eligible = due;
                    }
                }
            }
            if tx.query_opt("SELECT 1 FROM bank.bank_plans WHERE id=$1::text::uuid AND user_id=$2 AND payee=$3::text::uuid AND minor=$4 AND debit=$5 AND cadence=$6 AND times=$7::bigint AND first_ms=$8 AND source=$9
            AND NOT EXISTS (SELECT 1 FROM bank.bank_orders o WHERE o.plan=bank.bank_plans.id AND o.wallet)
            AND COALESCE((SELECT reference FROM bank.received_invoices WHERE plan=bank.bank_plans.id),'')=$10
            AND COALESCE((SELECT previous FROM bank.received_invoices WHERE plan=bank.bank_plans.id),'')=$11 AND COALESCE(bill_label,'')=$12
            AND (SELECT invoice_due_day FROM bank.received_invoices WHERE plan=bank.bank_plans.id) IS NOT DISTINCT FROM NULLIF($13::text,'')::date
            AND COALESCE(monthly_zone,'')=$14 AND bank.monthly_due(monthly_start,monthly_zone,1) IS NOT DISTINCT FROM $15 AND COALESCE((SELECT code FROM bank.shop_payments WHERE plan=bank.bank_plans.id),'')=$16",&[&id,&user,&payee,&minor,&debit,&cadence.name(),&times,&requested,&source,&reference,&previous,&label,&invoice_day,&zone,&next,&v("shopCode")]).map_err(|e|pg(&e))?.is_none(){return Err(invalid())}
            Ok(())
        });
        let order = written.and_then(|()| orders::first(self, d, user, id));
        if aside && order.is_err() {
            self.give_back(id);
        }
        let _told = new_payee::tell(d, Some(id));
        order
    }
    pub fn run(&self, d: &Deps<'_>) -> Result<(), Refusal> {
        let heard = new_payee::hear(d);
        let outgoing = orders::run(Some(self), d)
            .and(heard)
            .and(new_payee::tell(d, None));
        let both = outgoing
            .and(incoming::run(self, d))
            .and(self.firsts(d))
            .and(self.refunds(d))
            .and(asks::tell(d))
            .and(share::book(d));
        // A partner that doesn't say what it has holds up no payment. The next round asks again.
        match self.watch(d).and_then(|()| self.days(d)) {
            Err(ours @ Refusal::Other(_)) => both.and(Err(ours)),
            _ => both,
        }
    }
}
/// An invoice has its number and names the one before it, or neither.
fn invoice_reads(reference: &str, previous: &str) -> bool {
    reference.is_empty() == previous.is_empty()
        && (reference.is_empty()
            || (reference.len() <= 48
                && reference.starts_with(|c: char| c.is_ascii_alphanumeric())
                && reference
                    .bytes()
                    .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b"-_./".contains(&b))))
}
/// One invoice is paid once. The unique predecessor also handles two devices confirming different invoices at once.
fn note_invoice(
    tx: &mut postgres::Transaction<'_>,
    (id, user, payee): (&str, &str, &str),
    (reference, previous, day): (&str, &str, &str),
) -> Result<(), Refusal> {
    let recorded = tx.execute("INSERT INTO bank.received_invoices(plan,user_id,name,reference,previous,invoice_due_day)
        SELECT $1::text::uuid,$2,t.name,$4,$5,NULLIF($6::text,'')::date FROM bank.test_payees t WHERE t.user_id=$2 AND t.id=$3::text::uuid
        AND ($5='first' OR EXISTS (SELECT 1 FROM bank.received_invoices i WHERE i.user_id=$2 AND i.name=t.name AND i.plan::text=$5))
        ON CONFLICT DO NOTHING",&[&id,&user,&payee,&reference,&previous,&day]).map_err(|e|pg(&e))?;
    if recorded != 1 {
        return Err(invalid());
    }
    Ok(())
}
/// The same amount to the same account within a minute: the payment before it, which the person has to have confirmed (`confirmed`). Two at once wait here
/// for each other. An interval has no safe bucket boundary, so every date for this recipient and amount is held, and the actual times are compared.
/// `once`: it can't be paid twice by itself.
fn same_again(
    tx: &mut postgres::Transaction<'_>,
    (user, payee, minor, due): (&str, &str, i64, i64),
    confirmed: &str,
    once: bool,
) -> Result<Option<String>, Refusal> {
    let scope = format!(
        "dated-recipient:{user}:{}:{minor}",
        payee.to_ascii_lowercase()
    );
    tx.execute("SELECT pg_advisory_xact_lock(hashtext($1))", &[&scope])
        .map_err(|e| pg(&e))?;
    // Match the phone's order. A nearby payment still counts
    // when its confirmed successor falls outside the minute.
    let prior = if once {
        None
    } else {
        tx.query_opt(
            "WITH RECURSIVE nearby AS (
            SELECT o.id FROM bank.bank_orders o JOIN bank.bank_plans p ON p.id=o.plan
            WHERE p.user_id=$1 AND p.payee=$2::text::uuid AND p.minor=$3
            AND o.due_ms BETWEEN $4::bigint - 60000 AND $4::bigint + 60000
            AND NOT bank.never_paid(o.stage)
            ORDER BY o.due_ms DESC,o.id LIMIT 1
        ), chain(id) AS (
            SELECT id FROM nearby UNION
            SELECT r.id FROM bank.bank_orders r JOIN chain c ON r.repeated_from=c.id
            WHERE NOT bank.never_paid(r.stage)
        )
        SELECT c.id::text FROM chain c WHERE NOT EXISTS (
            SELECT 1 FROM bank.bank_orders r WHERE r.repeated_from=c.id
            AND NOT bank.never_paid(r.stage))",
            &[&user, &payee, &minor, &due],
        )
        .map_err(|e| pg(&e))?
        .map(|row| row.get::<_, String>(0))
    };
    if prior.as_deref().unwrap_or_default() != confirmed {
        return Err(refuse(
            "bank.partner_move_conflict",
            "Check the existing payment first.",
        ));
    }
    Ok(prior)
}
// Validate the calendar day without assigning it the timezone of the transfer.
fn invoice_day_valid(day: &str) -> bool {
    day.len() == 10
        && !day.starts_with("0000")
        && service_kit::time::zod_datetime(&format!("{day}T00:00:00Z"), false).is_some()
}

fn positive_ms(s: &str) -> Result<i64, Refusal> {
    s.parse::<i64>()
        .ok()
        .filter(|n| *n > 0 && s == n.to_string())
        .ok_or_else(invalid)
}

// An owner can still find and stop an existing monthly bill without a rail.
// Keep the ordinary "no bank here" answer for everyone else.
pub(crate) fn offline(d: &Deps<'_>, ctx: &Ctx<'_>) -> Option<Result<Json, Refusal>> {
    let user = ctx
        .principal
        .filter(|p| p.kid.is_none() && p.sub_account.is_none() && !p.sid.is_empty())?
        .user_id
        .as_str();
    if ctx.call.path == "bankPay.cancel" {
        if d.t.custody.bank_for(user).is_none() {
            return Some(Err(unavailable()));
        }
        if let Err(e) = super::dated::may_cancel(d, user) {
            return Some(Err(e));
        }
        return monthly::cancel(None, d, user, ctx);
    }
    if !matches!(ctx.call.path, "bankPay.home" | "bankPay.orders") {
        return None;
    }
    match with(d.store(), |c| {
        c.query_opt(
            "SELECT 1 FROM bank.bank_plans WHERE user_id=$1 AND monthly_zone IS NOT NULL UNION ALL SELECT 1 FROM bank.receiving_accounts WHERE user_id=$1 LIMIT 1",
            &[&user],
        )
        .map_err(|e| pg(&e))
    }) {
        Ok(None) => None,
        Err(e) => Some(Err(e)),
        Ok(Some(_)) if ctx.call.path == "bankPay.orders" => Some(orders::list(d, user)),
        Ok(Some(_)) => Some(Bank::home(d, user)),
    }
}
