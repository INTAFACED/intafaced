//! The test biller has one destination. The caller supplies neither an account nor a recipient.
//! A bill's private partner space is not a customer-created space. Only this bill can debit it.
use super::{Deps, Refusal, amount_of, at, in_tx, pg, text, validation, with};
use crate::automations::{
    bill_wait,
    dated::{self, Decision},
    new_payee,
};
use crate::door::Ctx;
use crate::partner::{AccountRef, MoveRequest, custody::Held, door::fits_a_day, payouts_account};
use crate::transfers::ports::assert_security_lock_open;
use service_kit::json::Json;
use service_kit::money::{Amount, format_amount};
use service_kit::time::{Instant, zod_datetime};

const ASSET: &str = "USDC";
/// Of `bank.dated_bills b`.
fn fields() -> String {
    format!(
        "b.id::text,b.user_id,b.label,b.amount::text,floor(extract(epoch from b.due_at)*1000)::int8,b.stage,b.receipt,b.bank_routed,{},b.sent_at IS NOT NULL,b.reviewed_ms,{}",
        dated::START,
        dated::UNSURE
    )
}
const DAY: i64 = 86_400_000;

fn enabled(d: &Deps<'_>) -> bool {
    d.w.pay_yourself
        .realised
        .as_ref()
        .is_some_and(|s| s.weekly_enabled())
}
#[derive(PartialEq, Eq)]
struct Bill {
    id: String,
    user: String,
    label: String,
    amount: Amount,
    due: Instant,
    stage: String,
    receipt: Option<String>,
    routed: bool,
    stops: dated::StopDay,
    sent: bool,
    reviewed: Option<i64>,
}
impl Bill {
    fn row(r: &postgres::Row) -> Result<Self, Refusal> {
        Ok(Self {
            id: r.try_get(0).map_err(|e| pg(&e))?,
            user: r.try_get(1).map_err(|e| pg(&e))?,
            label: r.try_get(2).map_err(|e| pg(&e))?,
            amount: amount_of(r.try_get(3).map_err(|e| pg(&e))?)?,
            due: Instant(r.try_get(4).map_err(|e| pg(&e))?),
            stage: r.try_get(5).map_err(|e| pg(&e))?,
            receipt: r.try_get(6).map_err(|e| pg(&e))?,
            routed: r.try_get(7).map_err(|e| pg(&e))?,
            stops: dated::StopDay {
                from: r.try_get(8).map_err(|e| pg(&e))?,
                unsure: r.try_get(11).map_err(|e| pg(&e))?,
            },
            sent: r.try_get(9).map_err(|e| pg(&e))?,
            reviewed: r.try_get(10).map_err(|e| pg(&e))?,
        })
    }
    fn pot(&self) -> AccountRef {
        AccountRef {
            space_id: Some(format!("{}{}", crate::partner::door::BILL, self.id)),
            ..AccountRef::main(&self.user, ASSET)
        }
    }
    fn key(&self, leg: &str) -> String {
        format!("dated-bill:{}:{leg}", self.id)
    }
    fn held(&self, bank: &Held<'_>, now: Instant) -> bool {
        let mut read = bank.balance(&self.pot(), now);
        if self.routed && read.amount != Some(self.amount) {
            let mut other = self.pot();
            other.space_id = Some(format!("{}{}", crate::partner::door::TRANSFER, self.id));
            read = bank.balance(&other, now);
        }
        !read.unavailable && read.as_of == Some(now) && read.amount == Some(self.amount)
    }
    fn view(&self, d: &Deps<'_>) -> Result<Json, Refusal> {
        let history = d.t.w.lock.pauses(&self.user, d.now().0).ok();
        self.view_at(d, history.as_ref(), &bill_wait::Room::default(), None)
    }
    fn view_at(
        &self,
        d: &Deps<'_>,
        history: Option<&crate::transfers::ports::Pauses>,
        room: &bill_wait::Room,
        route: Option<(&str, bool, Option<i64>, bool)>,
    ) -> Result<Json, Refusal> {
        let stage = if self.stage == "reserved"
            && !d
                .t
                .custody
                .bank_for(&self.user)
                .is_some_and(|bank| self.held(&bank, d.now()))
        {
            "checking"
        } else {
            &self.stage
        };
        let mut view = Json::obj([
            ("id", Json::str(self.id.clone())),
            ("name", Json::str(self.label.clone())),
            ("amount", Json::str(format_amount(self.amount))),
            ("dueAt", Json::str(self.due.iso())),
            ("bankRouted", Json::Bool(self.routed)),
            ("stage", Json::str(stage)),
            (
                "releaseFrozen",
                Json::Bool(
                    stage == "cancelling"
                        && !self.sent
                        && d.t
                            .w
                            .lock
                            .read(&self.user)
                            .is_ok_and(|state| state.self_frozen && !state.locked),
                ),
            ),
            ("receipt", super::opt_str(self.receipt.as_ref())),
        ]);
        let (status, transfer, turn, monthly) = route.unwrap_or((stage, false, None, false));
        bill_wait::Bill {
            id: &self.id,
            user: &self.user,
            stage: status,
            amount: self.amount,
            setup: self.stops.start(d.now().0),
            due: self.due.0,
            reviewed: self.reviewed,
            sent: self.sent,
            transfer,
            monthly,
            turn,
        }
        .explain(d, history, room, &mut view)?;
        Ok(view)
    }
    fn request(&self, leg: &str, from: AccountRef, to: AccountRef) -> MoveRequest {
        MoveRequest {
            key: self.key(leg),
            from,
            to,
            amount: self.amount,
            payees: None,
        }
    }
    fn move_once(bank: &Held<'_>, req: &MoveRequest, now: Instant) -> Result<String, Refusal> {
        let receipt = bank
            .move_(req, now)
            .or_else(|e| bank.move_by_key(&req.key).ok_or(e))?;
        if receipt.from != req.from || receipt.to != req.to || receipt.amount != req.amount {
            return Err(validation("The bank cannot confirm this bill."));
        }
        Ok(receipt.id)
    }
    /// Commit the exact move that consumes today's allowance while the
    /// owner is still looking at the decision. A retry uses the same key.
    fn pay_now(
        &mut self,
        tx: &mut postgres::Transaction<'_>,
        bank: &Held<'_>,
        checks: &dated::Checks,
        transfer: bool,
    ) -> Result<(), Refusal> {
        let now = checks.now;
        let main = AccountRef::main(&self.user, ASSET);
        let bill = self.pot();
        let mut pot = bill.clone();
        if transfer {
            pot.space_id = Some(format!("{}{}", crate::partner::door::TRANSFER, self.id));
        }
        if let Some(reserve) = bank.move_by_key(&self.key("reserve")) {
            if reserve.from != main
                || reserve.amount != self.amount
                || (reserve.to != pot && reserve.to != bill)
            {
                return Err(validation("Check the original reservation."));
            }
            pot = reserve.to;
        } else if transfer && bank.balance(&bill, now).amount == Some(self.amount) {
            pot = bill;
        }
        let payment = self.request("pay", pot.clone(), payouts_account(ASSET));
        let reserve = (self.stage == "waiting" && !self.held(bank, now))
            .then(|| self.request("reserve", main, pot));
        let Some(receipt) = dated::dispatch_with_reserve(
            tx,
            checks,
            bank,
            &self.id,
            (&payment, reserve.as_ref()),
            self.due.0,
            Some(now.0),
        )?
        else {
            let history = checks.history.as_ref().map_err(Clone::clone)?;
            let ready = Instant(dated::first_day(self.stops.start(now.0), history));
            return Err(crate::partner::refuse(
                crate::partner::door::OVER_THE_DAY,
                format!(
                    "The recipient is new or the amount is larger. Try again at {}.",
                    ready.iso()
                ),
            ));
        };
        self.reviewed = Some(now.0);
        self.sent = true;
        if self.routed {
            self.stage = "reserved".into();
        } else {
            self.stage = "paid".into();
            self.receipt = Some(receipt);
        }
        Ok(())
    }
    fn release(
        &self,
        checks: &dated::Checks,
        bank: &Held<'_>,
        now: Instant,
        main: AccountRef,
    ) -> Result<(), Refusal> {
        let cancel = self.request("cancel", self.pot(), main);
        if let Some(prior) = bank.move_by_key(&cancel.key) {
            if prior.from != cancel.from || prior.to != cancel.to || prior.amount != self.amount {
                return Err(validation("The bank cannot confirm this release."));
            }
            return Ok(());
        }
        if let Some(reserve) = bank.move_by_key(&self.key("reserve")) {
            if reserve.from != cancel.to
                || reserve.to != cancel.from
                || reserve.amount != self.amount
            {
                return Err(validation("Check the original reservation."));
            }
        } else {
            // Restored bills can have a funded pocket without a reserve receipt.
            let read = bank.balance(&cancel.from, now);
            if read.unavailable || read.as_of != Some(now) {
                return Err(crate::partner::partner_down());
            }
            if read.amount == Some(Amount::ZERO) {
                return Ok(());
            }
            if read.amount != Some(self.amount) {
                return Err(crate::partner::partner_down());
            }
        }
        assert_security_lock_open(&checks.observed, &self.user, "releasing a bill")?;
        Self::move_once(bank, &cancel, now)?;
        Ok(())
    }
    fn advance(
        &mut self,
        checks: &dated::Checks,
        bank: &Held<'_>,
        now: Instant,
        cancel: bool,
        tx: &mut postgres::Transaction<'_>,
    ) -> Result<(), Refusal> {
        if matches!(self.stage.as_str(), "paid" | "cancelled") {
            return Ok(());
        }
        let main = AccountRef::main(&self.user, ASSET);
        let payment = self.request("pay", self.pot(), payouts_account(ASSET));
        if let Some(prior) = bank.move_by_key(&payment.key) {
            if prior.from != payment.from
                || prior.to != payment.to
                || prior.amount != payment.amount
            {
                return Err(validation("The bank cannot confirm this bill."));
            }
            new_payee::record(tx, &self.id, prior.moved_at, bank.paid_early(&prior.key))?;
            self.receipt = Some(prior.id);
            self.stage = "paid".into();
            return Ok(());
        }
        let decision = if cancel || self.stage == "cancelling" {
            Decision::Ready
        } else {
            checks.status(self.stops.start(now.0), self.due.0, self.reviewed, now.0)
        };
        if cancel || self.stage == "cancelling" || decision == Decision::Expired {
            // A stop survives a freeze or a missing partner answer. It says
            // nothing about whether money was ever set aside.
            self.stage = "cancelling".into();
            self.release(checks, bank, now, main)?;
            self.stage = "cancelled".into();
            return Ok(());
        }
        if decision != Decision::Ready {
            return Ok(());
        }
        checks.send.clone()?;
        if self.stage == "waiting" {
            if !self.held(bank, now) {
                Self::move_once(bank, &self.request("reserve", main, self.pot()), now)?;
            }
            self.stage = "reserved".into();
            return Ok(());
        }
        if self.due.0 <= now.0
            && self.held(bank, now)
            && let Some(receipt) = dated::dispatch(
                tx,
                checks,
                bank,
                &self.id,
                &payment,
                self.due.0,
                self.reviewed,
            )?
        {
            self.receipt = Some(receipt);
            self.stage = "paid".into();
        }
        Ok(())
    }
}

pub(super) fn list(d: &Deps<'_>, user: &str) -> Result<Json, Refusal> {
    if !enabled(d) {
        return Ok(Json::Array(Vec::new()));
    }
    let rows = with(d.store(), |c| {
        let goes_now = crate::automations::bank::orders::goes_now();
        let turn = crate::automations::bank::orders::TURN;
        let fields = fields();
        c.query(&format!("SELECT {fields},o.stage,{goes_now},{turn},p.monthly_zone IS NOT NULL
          FROM bank.dated_bills b LEFT JOIN bank.bank_orders o ON b.bank_routed AND o.id=b.id
          LEFT JOIN bank.bank_plans p ON p.id=o.plan AND p.user_id=b.user_id
          WHERE b.user_id=$1 AND NOT EXISTS (SELECT 1 FROM bank.wallet_bills w WHERE w.id=b.id) ORDER BY (b.stage IN ('waiting','reserved','cancelling')) DESC,b.due_at,b.id LIMIT 100"),&[&user]).map_err(|e|pg(&e))
    })?;
    let history = if rows.is_empty() {
        None
    } else {
        d.t.w.lock.pauses(user, d.now().0).ok()
    };
    let room = bill_wait::Room::default();
    Ok(Json::Array(
        rows.iter()
            .map(|r| {
                Bill::row(r)?.view_at(
                    d,
                    history.as_ref(),
                    &room,
                    r.get::<_, Option<&str>>(12)
                        .map(|stage| (stage, r.get(13), r.get(14), r.get(15))),
                )
            })
            .collect::<Result<Vec<_>, _>>()?,
    ))
}

pub(crate) fn may_send(d: &Deps<'_>, user: &str, amount: Amount) -> Result<(), Refusal> {
    assert_security_lock_open(d.t.w.lock.as_ref(), user, "a bill payment")?;
    crate::transfers::moves::assert_can_send(d.t, user)?;
    crate::kyc_gates::assert_capability_active(
        d.t.w.kyc_gates.as_deref(),
        user,
        crate::kyc_gates::transfer_capability_for_asset(ASSET),
        "a bill payment",
    )?;
    crate::transfers::safety::assert_extras_allow(
        d.t.w.extras.as_ref(),
        user,
        crate::partner::PAYOUTS_OWNER,
        ASSET,
        amount,
    )
}

fn step(d: &Deps<'_>, id: &str, user: &str, cancel: bool) -> Result<Bill, Refusal> {
    let sql = format!(
        "SELECT {} FROM bank.dated_bills b WHERE id=$1::text::uuid AND user_id=$2 AND NOT bank_routed",
        fields()
    );
    let before = with(d.store(), |c| {
        let row = c
            .query_opt(&sql, &[&id, &user])
            .map_err(|e| pg(&e))?
            .ok_or_else(|| validation("Check the bill and try again."))?;
        Bill::row(&row)
    })?;
    if matches!(before.stage.as_str(), "paid" | "cancelled") {
        return Ok(before);
    }
    // A busy pool can outlive a permission. Ask again outside the transaction.
    // A post with an uncertain answer is reconciled by its original key.
    let started = std::time::Instant::now();
    let may_refresh = || started.elapsed() < std::time::Duration::from_secs(12);
    loop {
        let checks = dated::Checks::read(
            d,
            user,
            before.amount,
            !cancel && before.stage != "cancelling",
        );
        let custody = d.t.custody.observed(&checks.observed);
        let bank = custody.bank_for(user).ok_or_else(super::unset)?;
        let bill = in_tx(d.store(), |tx| {
            let row = tx
                .query_opt(&format!("{sql} FOR UPDATE"), &[&id, &user])
                .map_err(|e| pg(&e))?
                .ok_or_else(|| validation("Check the bill and try again."))?;
            let mut bill = Bill::row(&row)?;
            if matches!(bill.stage.as_str(), "paid" | "cancelled") {
                return Ok(bill);
            }
            if bill != before {
                if cancel {
                    return Err(validation("This bill changed. Check it again."));
                }
                return Ok(bill);
            }
            // Do not start a move or update retry_at on an expired reading.
            // On the final attempt still persist a requested cancellation.
            if !cancel && !checks.observed.current() && may_refresh() {
                return Ok(bill);
            }
            let now = d.now();
            let _pending = bill.advance(&checks, &bank, now, cancel, tx);
            #[cfg(debug_assertions)]
            if let Err(e) = &_pending {
                eprintln!(
                    "bill decision: {}, expired={}, waited={:?}",
                    match e {
                        Refusal::Bank(b) => b.row.code,
                        Refusal::Trpc(_) => "service",
                        Refusal::Other(_) => "storage",
                    },
                    !checks.observed.current(),
                    started.elapsed()
                );
            }
            // A lost reply is recovered by the same partner key. Back off to give the next bill its turn.
            let next = if bill.stage == "reserved" && bill.due.0 > now.0 {
                bill.due.0
            } else {
                let retry = now.0.saturating_add(30_000);
                // When its day is over, also while nobody has said that it was heard of: then they have said it.
                let eligible = bill
                    .stops
                    .from
                    .saturating_add(crate::partner::NEW_PAYEE_WAIT_MS);
                if eligible > now.0 {
                    retry.min(eligible)
                } else {
                    retry
                }
            };
            tx.execute(&format!("UPDATE bank.dated_bills SET stage=$2,receipt=$3,retry_at={} WHERE id=$1::text::uuid",at("$4")),&[&id,&bill.stage,&bill.receipt,&next]).map_err(|e|pg(&e))?;
            Ok(bill)
        })?;
        if !may_refresh() || checks.observed.current() || bill != before {
            return Ok(bill);
        }
    }
}

pub(super) fn save(d: &Deps<'_>, ctx: &Ctx<'_>) -> Result<Json, Refusal> {
    let p = ctx
        .principal
        .filter(|p| p.kid.is_none() && p.sub_account.is_none() && !p.sid.is_empty())
        .ok_or_else(super::unset)?;
    if !enabled(d) || d.t.custody.bank_for(&p.user_id).is_none() {
        return Err(super::unset());
    }
    let user = &p.user_id;
    let input = &ctx.input;
    let id = text(input, "id");
    let name = text(input, "name").trim();
    let due =
        zod_datetime(text(input, "dueAt"), true).ok_or_else(|| validation("Choose a due date."))?;
    let amount = amount_of(text(input, "amount"))?;
    let action = text(input, "action");
    if matches!(action, "resume" | "release") {
        let expected = text(input, "pause");
        let plan: Option<String> = with(d.store(), |c| {
            c.query_opt("SELECT o.plan::text FROM bank.bank_orders o JOIN bank.bank_plans p ON p.id=o.plan WHERE o.id::text=$1 AND p.user_id=$2",&[&id,&user]).map(|r|r.map(|r|r.get(0))).map_err(|e|pg(&e))
        })?;
        if plan.is_some() && action == "resume" {
            crate::automations::bank::Bank::ready(d)?;
            crate::automations::bank::may_pay(d, user)?;
        }
        let checks = dated::Checks::read(d, user, amount, action == "resume");
        let review = || {
            in_tx(d.store(), |tx| {
                let row=tx.query_opt(&format!("SELECT {} FROM bank.dated_bills b WHERE id::text=$1 AND user_id=$2 FOR UPDATE", fields()), &[&id,&user]).map_err(|e|pg(&e))?.ok_or_else(super::unset)?;
                let mut b = Bill::row(&row)?;
                let changed = || validation("This payment changed. Check it again.");
                if b.label != name
                    || b.due != due
                    || b.amount != amount
                    || b.routed != plan.is_some()
                    || b.sent
                    || !matches!(b.stage.as_str(), "reserved" | "waiting")
                {
                    return Err(changed());
                }
                assert_security_lock_open(&checks.observed, user, "reviewing a payment")?;
                let now = d.now();
                let Decision::Missed(end) =
                    checks.status(b.stops.start(now.0), due.0, b.reviewed, now.0)
                else {
                    return Err(changed());
                };
                if end.to_string() != expected || end > now.0 {
                    return Err(changed());
                }
                if action == "resume" {
                    let transfer = if b.routed {
                        let goes_now = crate::automations::bank::orders::goes_now();
                        tx.query_opt(&format!("SELECT {goes_now} FROM bank.bank_orders o JOIN bank.bank_plans p ON p.id=o.plan JOIN bank.test_payees t ON t.id=p.payee AND t.user_id=p.user_id JOIN bank.dated_bills b ON b.id=o.id WHERE o.id=$1::text::uuid AND p.user_id=$2 AND p.payee::text=$3 AND b.payee=t.token AND b.amount=p.debit::numeric/100 AND o.due_ms=$4 AND o.stage IN ('waiting','reserved') AND (p.monthly_zone IS NULL OR ($5 AND NOT p.monthly_stopped)) FOR SHARE OF o"),&[&id,&user,&text(input,"account"),&due.0,&d.can_pay_monthly()]).map_err(|e|pg(&e))?.ok_or_else(changed)?.get(0)
                    } else {
                        if !text(input, "account").is_empty() {
                            return Err(changed());
                        }
                        false
                    };
                    checks.send.clone()?;
                    let custody = d.t.custody.observed(&checks.observed);
                    let bank = custody.bank_for(user).ok_or_else(super::unset)?;
                    b.pay_now(tx, &bank, &checks, transfer)?;
                } else {
                    b.stage = "cancelling".into();
                }
                tx.execute(&format!("UPDATE bank.dated_bills SET reviewed_ms=$2,stage=$3,receipt=$5,retry_at={} WHERE id=$1::text::uuid",at("$4")),&[&id,&b.reviewed,&b.stage,&now.0,&b.receipt]).map_err(|e|pg(&e))?;
                let next = if b.sent { "submitting" } else { "cancelling" };
                if b.routed && tx.execute("UPDATE bank.bank_orders SET stage=$2,retry_ms=0 WHERE id=$1::text::uuid AND stage IN ('waiting','reserved')",&[&id,&next]).map_err(|e|pg(&e))?!=1 {
                return Err(changed());
            }
                Ok(b)
            })
        };
        let bill = if let Some(ref key) = plan {
            crate::locks::with_lock(d.store(), "bank-pay", key, review)?
        } else {
            review()?
        };
        // Commit the decision before touching the partner. A worker can
        // finish the same release if this request stops after either write.
        if !bill.routed && bill.stage == "cancelling" {
            return step(d, id, user, true)?.view(d);
        }
        return bill.view(d);
    }
    let cancel = text(input, "action") == "cancel";
    if cancel {
        dated::may_cancel(d, user)?;
    } else {
        dated::may_send(d, user, amount)?;
        fits_a_day(ASSET, amount)?;
    }
    if id.len() != 36
        || !id.bytes().enumerate().all(|(i, c)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                c == b'-'
            } else {
                c.is_ascii_hexdigit()
            }
        })
        || name.is_empty()
        || name.chars().count() > 60
        || name.chars().any(char::is_control)
        || amount <= Amount::ZERO
        || amount.scaled() % 10_000_000_000_000_000 != 0
        || due.0 % DAY != 0
    {
        return Err(validation(
            "Name a bill and enter dollars and cents with a due date.",
        ));
    }
    let now = d.now();
    if action == "preview" {
        if due.0 <= now.0 || due.0 > now.0.saturating_add(366 * DAY) {
            return Err(validation("Choose a future due date."));
        }
        return bill_wait::Bill {
            id,
            user,
            stage: "preview",
            amount,
            setup: now.0,
            due: due.0,
            reviewed: None,
            sent: false,
            transfer: false,
            monthly: false,
            turn: None,
        }
        .preview(d, name);
    }
    let existing = in_tx(d.store(), |c| {
        if !cancel && due.0 > now.0 && due.0 <= now.0.saturating_add(366 * DAY) {
            // A second review on another device has a different request ID.
            // Serialize the check and insert across bank processes. The same ID
            // still replays the original response. A cancelled bill may be replaced.
            let scope = format!("dated-bill:{user}:{}", due.0);
            c.execute("SELECT pg_advisory_xact_lock(hashtext($1))", &[&scope])
                .map_err(|e| pg(&e))?;
            let duplicate = c.query_opt(&format!(
                "SELECT 1 FROM bank.dated_bills WHERE user_id=$1 AND due_at={} AND lower(label)=lower($3) AND id<>$4::text::uuid AND stage<>'cancelled' LIMIT 1",at("$2")
            ), &[&user,&due.0,&name,&id]).map_err(|e|pg(&e))?;
            if duplicate.is_some() {
                return Err(crate::partner::refuse(
                    "bank.partner_move_conflict",
                    "A bill with this name and date already exists. Check it before setting money aside.",
                ));
            }
            c.execute(&format!("INSERT INTO bank.dated_bills (id,user_id,label,amount,due_at,stage,retry_at,set_up_at,payee) VALUES ($1::text::uuid,$2,$3,$4::text::numeric,{},'waiting',{},{},'practice-bill:'||lower(trim($3))) ON CONFLICT(id) DO NOTHING",at("$5"),at("$6"),at("$6")),&[&id,&user,&name,&format_amount(amount),&due.0,&now.0]).map_err(|e|pg(&e))?;
        }
        c.query_opt(
            &format!(
                "SELECT {} FROM bank.dated_bills b WHERE id=$1::text::uuid AND user_id=$2",
                fields()
            ),
            &[&id, &user],
        )
        .map_err(|e| pg(&e))?
        .as_ref()
        .map(Bill::row)
        .transpose()
    })?;
    if !existing.is_some_and(|r| r.label == name && r.due == due && r.amount == amount) {
        return Err(validation(
            "Check the bill and choose a future date within a year.",
        ));
    }
    let bill = step(d, id, user, cancel)?;
    if !cancel {
        // Nothing hangs on it: what isn't told now is told the next time around.
        let _told = new_payee::tell(d, Some(id));
    }
    bill.view(d)
}
pub fn run(d: &Deps<'_>) -> Result<(), Refusal> {
    if !enabled(d) {
        return Ok(());
    }
    let now = d.now().0;
    let rows = with(d.store(), |c| {
        c.query(&format!("SELECT id::text,user_id FROM bank.dated_bills WHERE NOT bank_routed AND stage IN ('waiting','reserved','cancelling') AND retry_at <= {} ORDER BY retry_at,id LIMIT 50",at("$1")),&[&now]).map_err(|e|pg(&e))
    })?;
    let mut ok = new_payee::hear(d).and(new_payee::tell(d, None)).is_ok();
    for r in rows {
        let id: &str = r.try_get(0).map_err(|e| pg(&e))?;
        let user: &str = r.try_get(1).map_err(|e| pg(&e))?;
        if step(d, id, user, false).is_err() {
            ok = false;
            // An early failure can precede advance's own retry. Leave a newer claim alone.
            let _retry = with(d.store(), |c| {
                c.execute(&format!("UPDATE bank.dated_bills SET retry_at={} WHERE id=$1::text::uuid AND user_id=$2
                    AND NOT bank_routed AND stage IN ('waiting','reserved','cancelling') AND retry_at <= {}", at("$3"), at("$4")),
                    &[&id, &user, &d.now().0.saturating_add(30_000), &now]).map_err(|e| pg(&e))
            });
        }
    }
    if !ok {
        return Err(super::unset());
    }
    Ok(())
}
