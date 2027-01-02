//! The plan lock serializes cancellation with dispatch. A separate partner
//! journal survives a crash between a money move and saving its receipt.
use super::{Bank, DAY, Deps, Json, Refusal, field, invalid, may_pay, pg, unavailable, with};
mod bill;
mod straight;
mod wait;
mod wallet;
use crate::automations::dated::{self, Decision};
use crate::{
    automations::bill_wait,
    locks::with_lock,
    partner::{
        AccountRef, MoveRequest,
        custody::Held,
        door::{BILL, OVER_THE_DAY, TRANSFER},
        payouts_account,
    },
    transfers::{notices::BillExpired, ports::Pauses},
};
use service_kit::money::Amount;
use service_kit::time::Instant;
pub(super) use wallet::dollars;
pub(super) use wallet::take as from_wallet;
/// A transfer that goes within a day of being asked for. It counts with whatever else leaves Spending that day. The first payment follows
/// this rule even on a repeating plan. Later occurrences have the bill allowance.
pub(crate) fn goes_now() -> String {
    // A larger old rent can only be routed when the bank already
    // requires a full day of waiting. It keeps its original bill pot.
    format!(
        "(o.occurrence=0 AND b.amount<={} AND o.due_ms<=floor(extract(epoch from b.set_up_at)*1000)::int8+86400000)",
        crate::partner::DAILY_SEND
    )
}
// A later occurrence is not short of money while the previous one's date
// still lies ahead. A worker retry on its own is not a calendar date.
pub(crate) const TURN: &str = "(SELECT prior.due_ms FROM bank.bank_orders prior
    WHERE prior.plan=o.plan AND prior.occurrence=o.occurrence-1)";
fn select() -> String {
    let immediate = goes_now();
    let (from, unsure) = (dated::START, dated::UNSURE);
    format!("SELECT o.id::text,o.plan::text,p.user_id,p.payee::text,t.token,t.currency,p.minor,p.debit,o.due_ms,o.stage,p.cadence,o.occurrence::int8,p.times::int8,o.retry_ms,COALESCE(floor(extract(epoch from b.set_up_at)*1000)::int8,o.due_ms),b.sent_at IS NOT NULL,COALESCE({immediate},false),(SELECT i.reference FROM bank.received_invoices i WHERE i.plan=o.plan),p.bill_label,o.left_ms,o.arrived_ms,b.reviewed_ms,o.repeated_from::text,
        (SELECT to_char(i.invoice_due_day,'YYYY-MM-DD') FROM bank.received_invoices i WHERE i.plan=o.plan),
        p.monthly_zone,extract(day from p.monthly_start)::int8,p.monthly_stopped,
        bank.monthly_due(p.monthly_start,p.monthly_zone,o.occurrence::integer+1),{TURN},
        CASE WHEN t.shop THEN t.name END,s.code,s.elsewhere_ms IS NOT NULL,s.late_ms,
        CASE WHEN s.back_ms IS NULL THEN (SELECT COALESCE(sum(f.cents),0)::int8 FROM bank.shop_refunds f WHERE f.paid=o.id AND NOT f.new_guest AND f.back_ms IS NOT NULL) ELSE p.debit END,COALESCE(s.ours,0),o.expired_ms IS NOT NULL,
        g.cents,g.cost>0,g.back_ms,g.arrived_ms,g.refused_ms IS NOT NULL,o.wallet,COALESCE(s.offer,o.offer),s.doubt_ms,COALESCE(s.straight,false),s.back_by_ms,w.cents,w.since,o.heard_ms,COALESCE({from},o.due_ms),COALESCE({unsure},false),s.came_ms IS NOT NULL,s.theirs,a.cents
     FROM bank.bank_orders o LEFT JOIN bank.dated_bills b ON b.id=o.bill JOIN bank.bank_plans p ON p.id=o.plan JOIN bank.test_payees t ON t.id=p.payee AND t.user_id=p.user_id LEFT JOIN bank.shop_payments s ON s.plan=p.id LEFT JOIN bank.new_guests g ON g.plan=p.id
     LEFT JOIN LATERAL (SELECT sum(f.cents)::int8 AS cents,min(f.gave_ms) AS since FROM bank.shop_refunds f
       WHERE f.paid=o.id AND NOT f.new_guest AND f.cents>0 AND f.gave_ms IS NOT NULL AND f.back_ms IS NULL) w ON true
     LEFT JOIN LATERAL (SELECT sum(f.cents)::int8 AS cents FROM bank.shop_refunds f
       WHERE f.paid=o.id AND NOT f.new_guest AND f.cents>0 AND f.gave_ms IS NULL AND f.refused_ms IS NULL AND f.back_ms IS NULL) a ON true")
}
pub(super) const CENT: i128 = 10_000_000_000_000_000;
pub(super) const RETRY_MS: i64 = 15_000;
/// A customer stands at the till. What hasn't left Spending by then never does: they have paid another way or gone.
const SHOP_MS: i64 = 120_000;
/// The same customer waits for the answer, so it is asked for sooner.
pub(super) const SHOP_RETRY_MS: i64 = 5_000;
/// From then on they may pay another way, at our risk. Only for a payment from before each partner said its own.
pub(super) const DOUBT_MS: i64 = 20_000;
/// Having been told so, they can still say that they did, also when the answer comes meanwhile.
const TELLS_MS: i64 = 1_800_000;
/// Also protect older requests that supplied a timestamp even for Pay now.
pub(super) fn immediate(due: i64, at: i64) -> bool {
    due <= at.saturating_add(1_000)
}
/// What still has to go out, or is on its way.
const GOING: &str = "stage NOT IN ('arrived','cancelled','returned','stopped')";
/// So many a round takes on, and so many that have arrived are asked about however much is going: one of them may have come back.
const ROUND: i64 = 48;
const ARRIVED_AT_LEAST: i64 = 8;
pub(super) const HOUR_MS: i64 = 3_600_000;
/// How long after the partner said that a payment is still there it is asked again: the older, the less often, from an hour to a day.
/// So one that came back is noticed within an hour on the first day, and always within a day.
fn rests_for(arrived: Option<i64>, now: i64) -> i64 {
    // Nobody said when it arrived: nothing tells how old it is, nor when it can't come back any more.
    arrived.map_or(DAY, |at| (now.saturating_sub(at) / 24).clamp(HOUR_MS, DAY))
}
#[derive(PartialEq, Eq)]
struct Order {
    id: String,
    plan: String,
    user: String,
    payee: String,
    token: String,
    currency: String,
    minor: i64,
    debit: i64,
    due: i64,
    stage: String,
    cadence: String,
    n: i64,
    times: i64,
    retry: i64,
    set_up: Instant,
    sent: bool,
    goes_now: bool,
    reference: Option<String>,
    label: Option<String>,
    left: Option<i64>,
    arrived: Option<i64>,
    reviewed: Option<i64>,
    repeated_from: Option<String>,
    invoice_due_day: Option<String>,
    zone: Option<String>,
    day: Option<i64>,
    stopped: bool,
    next: Option<i64>,
    turn: Option<i64>,
    shop: Option<String>,
    code: Option<String>,
    elsewhere: bool,
    late: Option<i64>,
    back: i64,
    /// Cents that the shop gave back and that aren't with them yet, and since when the partner has its rupiah.
    on_way: Option<(i64, i64)>,
    /// Cents that the shop asked to give back and that the partner hasn't answered for: it can still refuse, so nobody is promised them.
    asked_back: Option<i64>,
    /// Cents of `debit` that stay with us. The partner is sent the rest.
    ours: i64,
    /// Cents of `debit` that the partner asks beyond its own rate. Nothing: from before this was written down.
    theirs: Option<i64>,
    /// Its time ran out. Whether it may still have left, only the stage says.
    expired: bool,
    guest: Option<NewGuest>,
    /// Paid from their own wallet: Spending has no part in it, and its dollars wait in our contract. `wallet.rs` has all of its steps.
    wallet: bool,
    offer: Option<String>,
    /// How long its partner may take before this one is in doubt.
    doubt: i64,
    /// Its dollars go straight to the partner, and no contract of ours keeps them. `straight.rs` has its steps.
    straight: bool,
    /// Until when the partner says that they are back.
    back_by: Option<i64>,
    /// The partner says that it sent them back.
    came: bool,
    stops: dated::StopDay,
}
/// What a shop gives them for their first bill there.
#[derive(PartialEq, Eq)]
struct NewGuest {
    cents: i64,
    /// False: the sale went back, or never happened, and this with it.
    stands: bool,
    came: Option<i64>,
    /// When the shop has had its rupiah. They are the guest's seven days later.
    paid: Option<i64>,
    /// The partner didn't take it from the shop, so the guest has nothing yet.
    owed: bool,
}
impl NewGuest {
    fn view(&self) -> Json {
        let (state, at) = match self.came {
            Some(at) => ("came", Some(at)),
            None if !self.stands => ("none", None),
            None if self.owed => ("owed", None),
            None => (
                "waiting",
                self.paid.map(|at| at + super::refund::DAYS * super::DAY),
            ),
        };
        Json::obj([
            ("cents", Json::str(self.cents.to_string())),
            ("state", Json::str(state)),
            (
                "atMs",
                at.map_or(Json::Null, |at| Json::str(at.to_string())),
            ),
        ])
    }
}
fn over_the_day(e: &Refusal) -> bool {
    matches!(e, Refusal::Bank(b) if b.row.code == OVER_THE_DAY)
}
impl Order {
    fn row(r: &postgres::Row) -> Self {
        Self {
            id: r.get(0),
            plan: r.get(1),
            user: r.get(2),
            payee: r.get(3),
            token: r.get(4),
            currency: r.get(5),
            minor: r.get(6),
            debit: r.get(7),
            due: r.get(8),
            stage: r.get(9),
            cadence: r.get(10),
            n: r.get(11),
            times: r.get(12),
            retry: r.get(13),
            set_up: Instant(r.get(14)),
            sent: r.get(15),
            goes_now: r.get(16),
            reference: r.get(17),
            label: r.get(18),
            left: r.get(19),
            arrived: r.get(20),
            reviewed: r.get(21),
            repeated_from: r.get(22),
            invoice_due_day: r.get(23),
            zone: r.get(24),
            day: r.get(25),
            stopped: r.get(26),
            next: r.get(27),
            turn: r.get(28),
            shop: r.get(29),
            code: r.get(30),
            elsewhere: r.get(31),
            late: r.get(32),
            back: r.get(33),
            ours: r.get(34),
            theirs: r.get(52),
            expired: r.get(35),
            guest: r.get::<_, Option<i64>>(36).map(|cents| NewGuest {
                cents,
                stands: r.get(37),
                came: r.get(38),
                paid: r.get(39),
                owed: r.get(40),
            }),
            wallet: r.get(41),
            offer: r.get(42),
            doubt: r.get::<_, Option<i64>>(43).unwrap_or(DOUBT_MS),
            straight: r.get(44),
            back_by: r.get(45),
            came: r.get(51),
            asked_back: r.get(53),
            on_way: r.get::<_, Option<i64>>(46).zip(r.get::<_, Option<i64>>(47)),
            stops: dated::StopDay {
                from: r.get(49),
                unsure: r.get(50),
            },
        }
    }
    fn too_late(&self, now: i64) -> bool {
        self.code.is_some() && (self.elsewhere || now >= self.due.saturating_add(SHOP_MS))
    }
    fn open(&self) -> bool {
        !matches!(
            self.stage.as_str(),
            "arrived" | "cancelled" | "returned" | "stopped" | "returning" | "kept"
        )
    }
    /// A shop was paid, and the partner took that back. Of dollars that went straight to it the stage says so.
    fn reversed(&self) -> bool {
        let is_back = if self.wallet {
            self.came
        } else {
            self.stage == "returned"
        };
        self.code.is_some() && !self.straight && self.arrived.is_some() && is_back
    }
    fn in_doubt(&self, now: i64) -> bool {
        let told = match self.late {
            Some(late) => self.back == 0 && now < late.saturating_add(TELLS_MS),
            None => self.open() && now >= self.due.saturating_add(self.doubt),
        };
        // What came back needs no second word from them.
        self.code.is_some() && told && !self.came
    }
    fn amount(&self) -> Amount {
        Amount::from_scaled(i128::from(self.debit) * CENT)
    }
    fn pot(&self) -> AccountRef {
        let kind = if self.goes_now { TRANSFER } else { BILL };
        AccountRef {
            space_id: Some(format!("{kind}{}", self.id)),
            ..AccountRef::main(&self.user, "USDC")
        }
    }
    fn view(&self, d: &Deps<'_>) -> Result<Json, Refusal> {
        let history = d.t.w.lock.pauses(&self.user, d.now().0).ok();
        self.view_at(d, history.as_ref(), &bill_wait::Room::default())
    }
    fn view_at(
        &self,
        d: &Deps<'_>,
        history: Option<&crate::transfers::ports::Pauses>,
        room: &bill_wait::Room,
    ) -> Result<Json, Refusal> {
        let mut view = Json::obj([
            ("id", Json::str(&self.id)),
            ("plan", Json::str(&self.plan)),
            ("payee", Json::str(&self.payee)),
            ("minor", Json::str(self.minor.to_string())),
            ("currency", Json::str(&self.currency)),
            ("debit", Json::str(self.debit.to_string())),
            ("fee", Json::str("0")),
            ("dueMs", Json::str(self.due.to_string())),
            ("stage", Json::str(&self.stage)),
            ("cadence", Json::str(&self.cadence)),
            ("number", Json::str((self.n + 1).to_string())),
            (
                "times",
                Json::str(if self.zone.is_some() {
                    "ongoing".to_owned()
                } else {
                    self.times.to_string()
                }),
            ),
        ]);
        let main = AccountRef::main(&self.user, "USDC");
        if let Json::Object(fields) = &mut view {
            if let Some(zone) = &self.zone {
                let next = if self.stopped {
                    Json::Null
                } else {
                    Json::str(self.next.ok_or_else(invalid)?.to_string())
                };
                fields.push((
                    "monthly".to_owned(),
                    Json::obj([
                        ("day", Json::str(self.day.ok_or_else(invalid)?.to_string())),
                        ("timeZone", Json::str(zone)),
                        ("stopped", Json::Bool(self.stopped)),
                        ("nextMs", next),
                    ]),
                ));
            }
            for (key, value) in [
                ("billLabel", self.label.clone()),
                ("shop", self.shop.clone()),
                ("repeatedFrom", self.repeated_from.clone()),
                ("invoiceDueDay", self.invoice_due_day.clone()),
                ("leftMs", self.left.map(|t| t.to_string())),
                ("arrivedMs", self.arrived.map(|t| t.to_string())),
            ] {
                if let Some(value) = value {
                    fields.push((key.to_owned(), Json::str(value)));
                }
            }
            if self.wallet {
                fields.push(("fromWallet".to_owned(), Json::Bool(true)));
            }
            if self.straight {
                fields.push(("straight".to_owned(), Json::Bool(true)));
            }
            if self.reversed() {
                fields.push(("reversed".to_owned(), Json::Bool(true)));
            }
            if self.stage == "returning"
                && let Some(by) = self.back_by
            {
                fields.push(("backByMs".to_owned(), Json::str(by.to_string())));
            }
            if self.ours > 0 {
                fields.push(("ours".to_owned(), Json::str(self.ours.to_string())));
            }
            if let Some(theirs) = self.theirs {
                fields.push(("theirs".to_owned(), Json::str(theirs.to_string())));
            }
            if self.back > 0 {
                fields.push(("backCents".to_owned(), Json::str(self.back.to_string())));
            }
            if let Some((cents, since)) = self.on_way {
                let going = Json::obj([
                    ("cents", Json::str(cents.to_string())),
                    ("sinceMs", Json::str(since.to_string())),
                ]);
                fields.push(("backOnWay".to_owned(), going));
            }
            if let Some(cents) = self.asked_back {
                fields.push(("backAsked".to_owned(), Json::str(cents.to_string())));
            }
            if let Some(guest) = &self.guest {
                fields.push(("newGuest".to_owned(), guest.view()));
            }
            if self.expired && self.stage == "cancelled" {
                fields.push(("expired".to_owned(), Json::Bool(true)));
            }
            if self.elsewhere {
                fields.push(("elsewhere".to_owned(), Json::Bool(true)));
            } else if self.in_doubt(d.now().0) {
                fields.push(("inDoubt".to_owned(), Json::Bool(true)));
            }
        }
        if let Some(reference) = &self.reference
            && let Json::Object(fields) = &mut view
        {
            fields.push(("reference".to_owned(), Json::str(reference)));
        }
        if self.wallet {
            return Ok(view);
        }
        if self.stage == "waiting"
            && self.turn.is_none_or(|at| at <= d.now().0)
            && let Some(bank) = d.t.custody.bank_for(&self.user)
            && let Ok(free) = bank.free_now(&main, d.now())
            && free < self.amount()
            && bank
                .move_by_key(&format!("dated-bill:{}:reserve", self.id))
                .is_none()
            && let Json::Object(fields) = &mut view
        {
            let missing = i128::from(self.debit) - free.scaled() / CENT;
            fields.push(("missing".to_owned(), Json::str(missing.to_string())));
        }
        bill_wait::Bill {
            id: &self.id,
            user: &self.user,
            stage: &self.stage,
            amount: self.amount(),
            setup: self.stops.start(d.now().0),
            due: self.due,
            reviewed: self.reviewed,
            sent: self.sent,
            transfer: self.goes_now,
            monthly: self.zone.is_some(),
            turn: self.turn,
        }
        .explain(d, history, room, &mut view)?;
        Ok(view)
    }
    fn save(&mut self, d: &Deps<'_>, stage: &str) -> Result<(), Refusal> {
        let retry = match stage {
            "reserved" => self.due.max(d.now().0.saturating_add(RETRY_MS)),
            // Until the partner has answered. `finish` knows more.
            "arrived" => d.now().0.saturating_add(HOUR_MS),
            _ if self.code.is_some() => d.now().0.saturating_add(SHOP_RETRY_MS),
            _ => d.now().0.saturating_add(RETRY_MS),
        };
        self.save_at(d, stage, retry)
    }
    fn save_at(&mut self, d: &Deps<'_>, stage: &str, retry: i64) -> Result<(), Refusal> {
        let bill = match stage {
            "waiting" => "waiting",
            "cancelled" | "returned" | "stopped" => "cancelled",
            "cancelling" => "cancelling",
            "arrived" => "paid",
            _ => "reserved",
        };
        super::in_tx(d.store(), |tx| {
            let changed=tx.execute(
                "UPDATE bank.bank_orders SET stage=$2,retry_ms=$3,left_ms=COALESCE(left_ms,$4),arrived_ms=COALESCE(arrived_ms,$5),expired_ms=COALESCE(expired_ms,CASE WHEN $7 THEN $8::bigint END) WHERE id=$1::text::uuid AND stage=$6",
                &[&self.id, &stage, &retry,&self.left,&self.arrived,&self.stage,&self.expired,&d.now().0],
            )
            .map_err(|e| pg(&e))?;
            if changed != 1 {
                return Err(unavailable());
            }
            // One that came back to their wallet can be paid again under its number.
            let is_free = stage == "cancelled" || (self.wallet && stage == "returned");
            if is_free && self.reference.is_some() {
                tx.execute("UPDATE bank.received_invoices SET cancelled=true WHERE plan=$1::text::uuid AND user_id=$2",&[&self.plan,&self.user]).map_err(|e|pg(&e))?;
            }
            if self.wallet {
                return wait::follows(tx, &self.id, stage, d.now().0);
            }
            let n=tx.execute("UPDATE bank.dated_bills SET stage=$2,receipt=CASE WHEN $2='paid' THEN id::text END WHERE bank_routed AND id=$1::text::uuid AND user_id=$3",&[&self.id,&bill,&self.user]).map_err(|e|pg(&e))?;
            if n != 1 {
                return Err(invalid());
            }
            Ok(())
        })?;
        self.retry = retry;
        self.stage = stage.to_owned();
        Ok(())
    }
    /// Nobody chose this end. Somebody at a till has paid another way or gone, and a stopped plan was stopped by its owner.
    fn ran_out(&self, decision: Decision) -> bool {
        decision == Decision::Expired && self.code.is_none() && !self.stopped
    }
    /// Written down before any money moves back, in the step that stops it, so a crash in between forgets neither.
    fn expire(&mut self, d: &Deps<'_>) -> Result<(), Refusal> {
        self.expired = true;
        self.save(d, "cancelling")
            .inspect_err(|_| self.expired = false)
    }
    fn leg(&self, what: &str, from: AccountRef, to: AccountRef) -> MoveRequest {
        MoveRequest {
            key: format!("dated-bill:{}:{what}", self.id),
            from,
            to,
            amount: self.amount(),
            payees: None,
        }
    }
    fn prepare(
        &mut self,
        d: &Deps<'_>,
        checks: &dated::Checks,
        allowed: Result<(), Refusal>,
        held: &Held<'_>,
    ) -> Result<(), Refusal> {
        let main = AccountRef::main(&self.user, "USDC");
        let mut pot = self.pot();
        if self.goes_now {
            let old = AccountRef {
                space_id: Some(format!("{BILL}{}", self.id)),
                ..main.clone()
            };
            let state = d.t.partner.partner.as_ref().ok_or_else(unavailable)?.lock();
            state.sure()?;
            // A restored first occurrence may still have its old bill
            // pocket even if the reservation predates the journal.
            let key = |leg: &str| format!("dated-bill:{}:{leg}", self.id);
            let before = state
                .book
                .by_key(&key("reserve"))
                .map(|m| &m.to)
                .or_else(|| state.book.by_key(&key("pay")).map(|m| &m.from))
                .or_else(|| state.book.by_key(&key("cancel")).map(|m| &m.from));
            if before == Some(&old) {
                pot = old;
            } else if before.is_none() && state.book.amount(&old) != Amount::ZERO {
                if state.book.amount(&old) != self.amount()
                    || state.book.amount(&pot) != Amount::ZERO
                {
                    return Err(unavailable());
                }
                pot = old;
            }
        }
        let reserve = self.leg("reserve", main.clone(), pot.clone());
        let dispatch = self.leg("pay", pot.clone(), payouts_account("USDC"));
        let cancel = self.leg("cancel", pot, main.clone());
        let exists = |req: &MoveRequest| -> Result<bool, Refusal> {
            d.t.partner
                .partner
                .as_ref()
                .ok_or_else(unavailable)?
                .lock()
                .sure()?;
            let Some(prior) = held.move_by_key(&req.key) else {
                return Ok(false);
            };
            if prior.amount != req.amount || prior.from != req.from || prior.to != req.to {
                return Err(invalid());
            }
            Ok(true)
        };
        let post = |req: &MoveRequest| -> Result<(), Refusal> {
            if !exists(req)? {
                held.move_(req, d.now())?;
            }
            Ok(())
        };
        let sent = exists(&dispatch)?;
        if self.sent && !sent {
            // Without the local debit there is no basis for a credit.
            self.save(d, "review")?;
            return Err(unavailable());
        }
        let decision = if sent || self.stage == "cancelling" {
            Decision::Ready
        } else if self.too_late(d.now().0) {
            Decision::Expired
        } else {
            checks.status(
                self.stops.start(d.now().0),
                self.due,
                self.reviewed,
                d.now().0,
            )
        };
        if exists(&cancel)? || self.stage == "cancelling" || decision == Decision::Expired {
            if self.ran_out(decision) && !exists(&cancel)? {
                self.expire(d)?;
            }
            if sent {
                // The outgoing move is local. The bank must still settle the reference.
                if !self.sent {
                    super::in_tx(d.store(), |tx| {
                        dated::dispatch(
                            tx,
                            checks,
                            held,
                            &self.id,
                            &dispatch,
                            self.due,
                            self.reviewed,
                        )
                    })?;
                    self.sent = true;
                }
                return self.save(d, "cancelling");
            }
            // A restored Payday pocket may predate its reserve receipt.
            // Only this order's exact balance may stand in for that receipt.
            let funded = if exists(&reserve)? {
                true
            } else {
                let state = d.t.partner.partner.as_ref().ok_or_else(unavailable)?.lock();
                state.sure()?;
                let balance = state.book.amount(&reserve.to);
                if balance != Amount::ZERO && balance != reserve.amount {
                    return Err(unavailable());
                }
                balance == reserve.amount
            };
            if funded {
                post(&cancel)?;
            }
            return self.save(d, "cancelled");
        }
        if !sent {
            if self.stage == "submitting" {
                self.save(d, "reserved")?;
            }
            if decision != Decision::Ready {
                #[cfg(debug_assertions)]
                eprintln!("bank order needs review or updated pause history");
                return self.save(d, &self.stage.clone());
            }
            // Never rebuild a past dispatch by taking from Spending a second time.
            if !matches!(self.stage.as_str(), "waiting" | "reserved" | "submitting") {
                return self.save(d, "review");
            }
            allowed?;
            checks.send.clone()?;
            // After a restart that forgot, what was set aside lies there again without its old move.
            let there = held.balance(&reserve.to, d.now()).amount == Some(reserve.amount);
            match if there { Ok(()) } else { post(&reserve) } {
                // Something else may have taken the last dollars since review.
                // A failed Pay now must never turn into a standing instruction.
                Err(Refusal::Bank(b))
                    if b.row.code == "bank.partner_insufficient_funds"
                        && self.stage == "waiting"
                        && self.reviewed.is_none() =>
                {
                    // A scheduled bill can still be covered right up to its due time.
                    // Even the last retry before then must give it that chance.
                    let now = d.now().0;
                    if now < self.due {
                        return self.save_at(
                            d,
                            "waiting",
                            self.due.min(now.saturating_add(RETRY_MS)),
                        );
                    }
                    self.save(d, "cancelled")?;
                    return Err(super::short_of_money(held.free_now(&main, d.now())?));
                }
                Err(e)
                    if self.goes_now
                        && (self.reference.is_none() || immediate(self.due, self.set_up.0))
                        && self.reviewed.is_none()
                        && self.stage == "waiting"
                        && over_the_day(&e) =>
                {
                    self.save(d, "cancelled")?;
                    return Err(e);
                }
                done => done?,
            }
            if self.due > d.now().0 {
                return self.save(d, "reserved");
            }
            // Commit the handoff before the partner can answer. Only a definite non-payment reopens cancellation.
            self.save(d, "submitting")?;
            let posted = super::in_tx(d.store(), |tx| {
                dated::dispatch(
                    tx,
                    checks,
                    held,
                    &self.id,
                    &dispatch,
                    self.due,
                    self.reviewed,
                )
            });
            match posted {
                Ok(Some(_)) => {}
                Ok(None) => return self.save(d, "reserved"),
                Err(e) => {
                    if !exists(&dispatch)? {
                        self.save(d, "reserved")?;
                    }
                    return Err(e);
                }
            }
        } else if !self.sent || matches!(self.stage.as_str(), "waiting" | "reserved") {
            // The journal committed and the app restarted before saving the handoff.
            super::in_tx(d.store(), |tx| {
                dated::dispatch(
                    tx,
                    checks,
                    held,
                    &self.id,
                    &dispatch,
                    self.due,
                    self.reviewed,
                )
            })?;
            self.save(d, "submitting")?;
        }
        self.sent = true;
        // The journal has committed. Claim this attempt before releasing the plan lock.
        self.save(d, &self.stage.clone())
    }

    fn ask(
        &mut self,
        d: &Deps<'_>,
        bank: &Bank,
        load: &impl Fn() -> Result<Order, Refusal>,
    ) -> Result<Json, Refusal> {
        let (answer, head) = self.look_up(d, bank)?;
        if field(&answer, "ref")? != self.id
            || field(&answer, "state")? != "missing"
            || !matches!(self.stage.as_str(), "submitting" | "cancelling")
        {
            return Ok(answer);
        }
        // No database connection spans a bank or Identity call. Check the
        // observation against the current claim, then let the bank serialize
        // cancel-if-absent with any submission already in flight.
        if self.stage != "cancelling" {
            let allowed = may_pay(d, &self.user);
            let checks = dated::Checks::read(d, &self.user, self.amount(), true);
            with_lock(d.store(), "bank-pay", &self.plan.clone(), || {
                if load()? != *self || !checks.observed.current() {
                    return Err(unavailable());
                }
                let history = checks.history.as_ref().ok();
                match self.verdict(d, history, allowed.and(checks.send.clone()))? {
                    Verdict::Goes => Ok(()),
                    Verdict::RanOut => self.expire(d),
                    Verdict::Stops => self.save(d, "cancelling"),
                }
            })?;
        }
        if self.stage == "cancelling" {
            return self.confirm_stop(d, bank, &answer, head, None);
        }
        self.hand_over(d, bank, &answer, head, None)
    }
    /// Whether the partner may be asked to pay this now. The one rule for every way of paying, and it is asked right before the partner is.
    /// An error: it can't be said right now, so nothing goes out and nothing is given up. The next round asks again.
    fn verdict(
        &self,
        d: &Deps<'_>,
        history: Option<&Pauses>,
        allowed: Result<(), Refusal>,
    ) -> Result<Verdict, Refusal> {
        let history = history.ok_or_else(unavailable)?;
        // The dates come from another clock, which can be a little ahead of ours.
        let now = d.now().0.max(history.observed);
        let decision = dated::decide(
            Some(history),
            self.stops.start(now),
            self.due,
            self.reviewed,
            now,
        );
        let has_ended = history.periods.iter().all(|(_, end)| end.is_some());
        if decision == Decision::Unknown || decision == Decision::Wait && has_ended {
            return Err(unavailable());
        }
        // A stopped plan can still have a handoff that never reached
        // this book. Only its confirmed cancel can release that debit.
        if self.ran_out(decision) {
            return Ok(Verdict::RanOut);
        }
        if decision != Decision::Ready
            || self.too_late(d.now().0)
            || (self.zone.is_some() && (!d.monthly_bills || self.stopped))
        {
            return Ok(Verdict::Stops);
        }
        match allowed {
            Ok(()) => Ok(Verdict::Goes),
            // Only a definite refusal ends this instruction. Keep the
            // original reference for the next lookup after a lost read.
            Err(reason) if is_sure_no(&reason) => Ok(Verdict::Stops),
            Err(reason) => Err(reason),
        }
    }
    /// What the partner has under this number. Its book has to be the one that had it first.
    fn look_up(&self, d: &Deps<'_>, bank: &Bank) -> Result<(Json, Option<i64>), Refusal> {
        let (head, day) = self.before_it_went(d)?;
        let mut query = Json::obj([("op", Json::str("lookup")), ("ref", Json::str(&self.id))]);
        if let (Some(day), Json::Object(fields)) = (day, &mut query) {
            fields.push(("day".to_owned(), Json::str(day)));
        }
        let answer = bank.ask(query)?;
        // Bind a reference before its first submission. A replacement book
        // cannot confirm, cancel or submit an existing instruction.
        let book = field(&answer, "bookId")?;
        let same = with(d.store(), |c| {
            c.execute("UPDATE bank.bank_orders SET book_id=$2::text::uuid,heard_ms=$3 WHERE id=$1::text::uuid AND (book_id IS NULL OR book_id=$2::text::uuid)",&[&self.id,&book,&d.now().0]).map_err(|e|pg(&e))
        })?;
        let answer = if same == 1 {
            answer
        } else {
            Json::obj([("state", Json::str("review")), ("ref", Json::str(&self.id))])
        };
        Ok((answer, head))
    }
    /// Asks the partner to pay, once. `payment`: what of the payer's own dollars waits for it in our contract.
    fn hand_over(
        &self,
        d: &Deps<'_>,
        bank: &Bank,
        answer: &Json,
        head: Option<i64>,
        payment: Option<&Json>,
    ) -> Result<Json, Refusal> {
        let book = field(answer, "bookId")?;
        let mut request = Json::obj([
            ("op", Json::str("submit")),
            ("bookId", Json::str(book)),
            ("ref", Json::str(&self.id)),
            ("token", Json::str(&self.token)),
            ("currency", Json::str(&self.currency)),
            ("minor", Json::str(self.minor.to_string())),
            ("debit", Json::str((self.debit - self.ours).to_string())),
            ("fee", Json::str("0")),
        ]);
        if let Some(reference) = &self.reference
            && let Json::Object(fields) = &mut request
        {
            fields.push(("reference".to_owned(), Json::str(reference)));
        }
        if let Some(code) = &self.code
            && let Json::Object(fields) = &mut request
        {
            fields.push(("code".to_owned(), Json::str(code)));
        }
        if let Some(payment) = payment
            && let Json::Object(fields) = &mut request
        {
            fields.push(("payment".to_owned(), payment.clone()));
        }
        if self.code.is_some() {
            bank.note_head(d, &self.plan, answer)?;
        } else if self.wallet {
            self.note_head(d, answer)?;
        }
        // A restored book can be missing an already accepted transfer. A
        // counter can grow back to the same height, so claim the reference
        // once before submitting, even if the reply never gets here.
        let first = with(d.store(), |c| {
            c.execute(
                "UPDATE bank.bank_orders SET attempted=true
                WHERE id=$1::text::uuid AND book_id=$2::text::uuid AND stage='submitting' AND NOT attempted",
                &[&self.id, &book],
            )
            .map_err(|e| pg(&e))
        })?;
        // Where a shop's partner takes one number once, for ever, has lost nothing since and doesn't know this one, the request never
        // arrived: the same number goes again, and a first one that is still on its way changes nothing.
        if first != 1 && !never_arrived(answer, head)? {
            return Ok(Json::obj([("state", Json::str("review"))]));
        }
        let said = bank.ask(request);
        if said.is_err() && self.code.is_some() {
            super::rail::unsure(d, &self.plan)?;
        }
        said
    }
    /// How many payments the partner had then, and its own day. Nothing of a bill from Spending, or of a payment that hasn't gone yet.
    fn before_it_went(&self, d: &Deps<'_>) -> Result<(Option<i64>, Option<String>), Refusal> {
        let from = match (&self.code, self.wallet) {
            (Some(_), _) => {
                "SELECT head,sent_day FROM bank.shop_payments WHERE plan=$1::text::uuid"
            }
            (None, true) => "SELECT head,sent_day FROM bank.bank_orders WHERE plan=$1::text::uuid",
            (None, false) => return Ok((None, None)),
        };
        with(d.store(), |c| {
            c.query_opt(from, &[&self.plan])
                .map(|row| row.map_or((None, None), |r| (r.get(0), r.get(1))))
                .map_err(|e| pg(&e))
        })
    }

    fn confirm_stop(
        &self,
        d: &Deps<'_>,
        bank: &Bank,
        answer: &Json,
        head: Option<i64>,
        payment: Option<&Json>,
    ) -> Result<Json, Refusal> {
        let book = field(answer, "bookId")?;
        // Stopping an unsent payment is repeatable. Only a submission can
        // consume the attempt, and a stopped row cannot start one.
        let unsent = with(d.store(), |c| {
            let sql = "SELECT NOT attempted FROM bank.bank_orders
                       WHERE id=$1::text::uuid AND book_id=$2::text::uuid AND stage='cancelling'";
            c.query_opt(sql, &[&self.id, &book])
                .map(|row| row.is_some_and(|r| r.get(0)))
                .map_err(|e| pg(&e))
        })?;
        if !unsent && !never_arrived(answer, head)? {
            return Ok(Json::obj([("state", Json::str("review"))]));
        }
        let mut cancel = Json::obj([
            ("op", Json::str("cancel")),
            ("ref", Json::str(&self.id)),
            ("bookId", Json::str(book)),
        ]);
        if let Some(payment) = payment
            && let Json::Object(fields) = &mut cancel
        {
            fields.push(("payment".to_owned(), payment.clone()));
        }
        bank.ask(cancel)
    }

    /// The partner speaks of this very payment, with this shop and these amounts.
    fn is_this(&self, answer: &Json, state: &str) -> Result<bool, Refusal> {
        Ok(matches!(
            state,
            "accepted" | "on_way" | "arrived" | "returned" | "stopped" | "returning" | "kept"
        ) && field(answer, "ref")? == self.id
            && field(answer, "token")? == self.token
            && field(answer, "currency")? == self.currency
            && field(answer, "minor")? == self.minor.to_string()
            && field(answer, "debit")? == (self.debit - self.ours).to_string()
            && field(answer, "fee")? == "0")
    }
    /// Only the partner knows when money left and arrived. A retry or a later lookup cannot move those times.
    fn note_times(&mut self, answer: &Json) {
        if let Some(Json::Array(events)) = answer.get("events") {
            let time = |state: &str| {
                events
                    .iter()
                    .find(|e| field(e, "state").ok() == Some(state))
                    .and_then(|e| e.get("at"))
                    .and_then(Json::as_whole)
                    .filter(|at| *at > 0)
            };
            self.left = self.left.or_else(|| time("on_way"));
            self.arrived = self.arrived.or_else(|| time("arrived"));
        }
    }
    /// What the shop gave back of it already went to the guest by itself. A refund that is still open at the partner moves nothing any more: all of the
    /// payment is back, so its dollars go to the guest now, with the rest. Whichever is written first, this or that the partner gave it (`settle` in
    /// `refund.rs`), the other one sees it. Asked again, this says the same.
    /// `at`: when it came back. Written down first: from here on the shop has nothing of it to give back, the guest can't say any more that they paid
    /// another way, and a refund that is found late brings nothing (`found_late` in `days.rs`).
    fn left_to_return(&self, d: &Deps<'_>, at: i64) -> Result<i64, Refusal> {
        let gone: i64 = super::in_tx(d.store(), |tx| {
            tx.execute(
                "UPDATE bank.shop_payments SET came_ms=COALESCE(came_ms,$2) WHERE plan=$1::text::uuid",
                &[&self.plan, &at],
            )
            .map_err(|e| pg(&e))?;
            tx.execute(
                "UPDATE bank.shop_refunds SET cents=0,ours=CASE WHEN new_guest THEN ours ELSE 0 END
                 WHERE paid=$1::text::uuid AND refused_ms IS NULL AND gave_ms IS NULL AND cents>0",
                &[&self.id],
            )
            .map_err(|e| pg(&e))?;
            tx.query_one(
                "SELECT COALESCE(sum(cents),0)::int8 FROM bank.shop_refunds WHERE paid=$1::text::uuid AND refused_ms IS NULL",
                &[&self.id],
            )
            .map(|r| r.get(0))
            .map_err(|e| pg(&e))
        })?;
        Ok((self.debit - gone).max(0))
    }
    fn finish(&mut self, d: &Deps<'_>, held: &Held<'_>, answer: Json) -> Result<(), Refusal> {
        let next = field(&answer, "state")?;
        let cancelled = next == "cancelled"
            && field(&answer, "ref")? == self.id
            && matches!(self.stage.as_str(), "cancelling" | "submitting" | "review");
        if !cancelled
            && (!self.is_this(&answer, next)?
                || (self.reference.is_some()
                    && field(&answer, "reference").ok() != self.reference.as_deref())
                || ((self.stage == "arrived" || self.arrived.is_some())
                    && !matches!(next, "arrived" | "returned"))
                || ((self.stage == "on_way" || self.left.is_some())
                    && matches!(next, "accepted" | "stopped")))
        {
            return self.save(d, "review");
        }
        self.note_times(&answer);
        if cancelled || matches!(next, "returned" | "stopped") {
            let left = Amount::from_scaled(i128::from(self.left_to_return(d, d.now().0)?) * CENT);
            let back = MoveRequest {
                amount: left,
                ..self.leg(
                    "return",
                    payouts_account("USDC"),
                    AccountRef::main(&self.user, "USDC"),
                )
            };
            d.t.partner
                .partner
                .as_ref()
                .ok_or_else(unavailable)?
                .lock()
                .sure()?;
            // Whoever had paid another way has their dollars back already.
            let has_back = held.move_by_key(&format!("dated-bill:{}:refund:elsewhere", self.id));
            if let Some(prior) = held.move_by_key(&back.key) {
                if prior.amount != back.amount || prior.from != back.from || prior.to != back.to {
                    return Err(invalid());
                }
            } else if has_back.is_none() && left > Amount::ZERO {
                held.move_(&back, d.now())?;
            }
            // Paid twice or not, the shop has no rupiah of it any more that somebody here could ask for.
            super::rail::alarm(d, "paid_twice", &self.plan, None)?;
        }
        if next == "arrived" && self.open() && self.in_doubt(d.now().0) {
            super::rail::settled_late(d, &self.plan)?;
        }
        if next == "arrived" && self.elsewhere {
            let back = self.leg(
                "refund:elsewhere",
                payouts_account("USDC"),
                AccountRef::main(&self.user, "USDC"),
            );
            d.t.partner
                .partner
                .as_ref()
                .ok_or_else(unavailable)?
                .lock()
                .sure()?;
            if held.move_by_key(&back.key).is_none() {
                held.move_(&back, d.now())?;
            }
            super::rail::paid_twice(d, &self.plan)?;
        }
        // Only a confirmed reply can end the ninety days of follow-up.
        // A gap in polling, even a long one, is not an answer from the bank.
        if next == "arrived" {
            let now = d.now().0;
            let is_over = self
                .arrived
                .is_some_and(|at| now >= at.saturating_add(90 * DAY));
            let again = if is_over {
                i64::MAX
            } else {
                now.saturating_add(rests_for(self.arrived, now))
            };
            return self.save_at(d, next, again);
        }
        self.save(d, next)
    }
}

/// What `Order::verdict` says of a payment that the partner hasn't got.
enum Verdict {
    Goes,
    Stops,
    /// Nobody could send it in its time.
    RanOut,
}
/// They may not pay: frozen, locked or not allowed to. Anything else is an answer that got lost.
fn is_sure_no(reason: &Refusal) -> bool {
    matches!(reason, Refusal::Bank(b) if matches!(b.row.code,
        "bank.security_locked" | "bank.account_frozen_self"
        | "bank.sender_cannot_send" | "bank.capability_inactive"
        | "bank.capability_required" | "bank.extra_controls_pending"))
}
/// `head`: how many payments the partner had before this one was sent.
fn never_arrived(answer: &Json, head: Option<i64>) -> Result<bool, Refusal> {
    let Some(head) = head else {
        return Ok(false);
    };
    Ok(super::wire::once_for_ever(answer)
        && field(answer, "state")? == "missing"
        && super::rail::whole(answer, "orders")? >= head)
}

pub(super) fn list(d: &Deps<'_>, user: &str) -> Result<Json, Refusal> {
    // Before the payments: a bill pressed in between stands in both, and never in none.
    let waits = wait::list(d, user)?;
    let rows = with(d.store(), |c| {
        c.query(
            &format!(
                "{} WHERE p.user_id=$1 ORDER BY o.due_ms DESC,o.id LIMIT 200",
                select()
            ),
            &[&user],
        )
        .map_err(|e| pg(&e))
    })?;
    let history = if rows.is_empty() {
        None
    } else {
        d.t.w.lock.pauses(user, d.now().0).ok()
    };
    let room = bill_wait::Room::default();
    let of = wait::paid(d, user)?;
    Ok(Json::Array(
        waits
            .into_iter()
            .map(Ok)
            .chain(rows.iter().map(|r| {
                let mut view = Order::row(r).view_at(d, history.as_ref(), &room)?;
                // Not a part of `Order`: two readings of one payment are the same, whenever the partner was last heard.
                if let (Some(heard), Json::Object(fields)) =
                    (r.get::<_, Option<i64>>(48), &mut view)
                {
                    fields.push(("heardMs".to_owned(), Json::str(heard.to_string())));
                }
                if let (Some(waited), Json::Object(fields)) =
                    (of.get(&r.get::<_, String>(0)), &mut view)
                {
                    fields.push(("waited".to_owned(), Json::str(waited)));
                }
                Ok(view)
            }))
            .collect::<Result<_, _>>()?,
    ))
}
fn load(d: &Deps<'_>, user: &str, plan: &str, n: i64) -> Result<Order, Refusal> {
    let row = with(d.store(), |c| {
        c.query_opt(
            &format!(
                "{} WHERE p.user_id=$1 AND p.id=$2::text::uuid AND o.occurrence=$3::bigint",
                select()
            ),
            &[&user, &plan, &n],
        )
        .map_err(|e| pg(&e))
    })?
    .ok_or_else(invalid)?;
    Ok(Order::row(&row))
}
pub(super) fn process(
    bank: Option<&Bank>,
    d: &Deps<'_>,
    user: &str,
    plan: &str,
    n: i64,
) -> Result<Json, Refusal> {
    let load = || load(d, user, plan, n);
    // A busy plan can outlive the readings taken before its lock. Reacquire
    // fresh readings outside the lock. Never repeat an external submission.
    let started = std::time::Instant::now();
    let (mut order, ask) = loop {
        let before = load()?;
        if before.wallet {
            return wallet::advance(bank.ok_or_else(unavailable)?, d, &before, false);
        }
        if matches!(before.stage.as_str(), "cancelled" | "returned" | "stopped")
            || (before.sent && before.retry > d.now().0)
        {
            return before.view(d);
        }
        // A temporarily closed test bank can still release an expired or
        // cancelled reservation. No new hold or dispatch may start here.
        let enabled = before.zone.is_none() || (d.monthly_bills && !before.stopped);
        let sending = enabled && bank.is_some() && !before.sent && before.stage != "cancelling";
        let allowed = if bank.is_none() || !enabled {
            Err(unavailable())
        } else if sending {
            Bank::ready(d).and_then(|()| may_pay(d, user))
        } else {
            Ok(())
        };
        let checks = dated::Checks::read(d, user, before.amount(), sending);
        let custody = d.t.custody.observed(&checks.observed);
        let (order, ask) = with_lock(d.store(), "bank-pay", plan, || {
            let mut order = load()?;
            if order != before || !checks.observed.current() {
                #[cfg(debug_assertions)]
                eprintln!(
                    "bank order recheck: changed={}, expired={}, waited={:?}",
                    order != before,
                    !checks.observed.current(),
                    started.elapsed()
                );
                return Ok((order, false));
            }
            let held = custody.bank_for(user).ok_or_else(unavailable)?;
            if let Err(e) = order.prepare(d, &checks, allowed, &held) {
                #[cfg(debug_assertions)]
                eprintln!(
                    "bank order prepare: {}, expired={}, waited={:?}",
                    match &e {
                        Refusal::Bank(b) => b.row.code,
                        Refusal::Trpc(_) => "service",
                        Refusal::Other(_) => "storage",
                    },
                    !checks.observed.current(),
                    started.elapsed()
                );
                if order.stage == "cancelled" {
                    // A single month can run short while the plan still stands.
                    // Its receipt must say so even on the very first attempt.
                    if order.zone.is_some() {
                        return Ok((order, false));
                    }
                    return Err(e);
                }
                order.save(d, &order.stage.clone())?;
                return Ok((order, false));
            }
            let ask = order.sent
                && matches!(
                    order.stage.as_str(),
                    "submitting" | "accepted" | "on_way" | "arrived" | "cancelling" | "review"
                );
            Ok((order, ask))
        })?;

        if !ask
            && !order.sent
            && !checks.observed.current()
            && started.elapsed() < std::time::Duration::from_secs(12)
        {
            continue;
        }
        break (order, ask);
    };
    let Some(bank) = bank.filter(|_| ask) else {
        return order.view(d);
    };
    // The rail knows this one immutable reference. A late answer cannot overtake
    // a later observation. A missing answer leaves the claimed attempt for lookup.
    let Ok(answer) = order.ask(d, bank, &load) else {
        return order.view(d);
    };
    let observed = d.t.custody.observe(user);
    let custody = d.t.custody.observed(&observed);
    let current = with_lock(d.store(), "bank-pay", plan, || {
        let mut current = load()?;
        if current == order {
            let held = custody.bank_for(user).ok_or_else(unavailable)?;
            if current.finish(d, &held, answer).is_err() {
                current.save(d, &current.stage.clone())?;
            }
        }
        Ok(current)
    })?;
    current.view(d)
}
pub(super) fn first(bank: &Bank, d: &Deps<'_>, user: &str, plan: &str) -> Result<Json, Refusal> {
    process(Some(bank), d, user, &plan.to_ascii_lowercase(), 0)
}
pub(super) fn cancel(
    bank: Option<&Bank>,
    d: &Deps<'_>,
    user: &str,
    id: &str,
) -> Result<Json, Refusal> {
    let plan = id.to_ascii_lowercase();
    // One that is being paid is called off first. Signed already, it can't be.
    if let wait::Stop::First(payment) = wait::stop(d, user, &plan)? {
        wallet::call_off(bank, d, user, &payment)?;
    }
    match wait::stop(d, user, &plan)? {
        wait::Stop::Done => return list(d, user),
        wait::Stop::First(_) => return Err(unavailable()),
        wait::Stop::NotOne => {}
    }
    if wallet::call_off(bank, d, user, &plan)? {
        return list(d, user);
    }
    let pending = with_lock(d.store(), "bank-pay", &plan, || {
        with(d.store(), |c| {
            c.query("UPDATE bank.bank_orders o SET stage='cancelling',retry_ms=0 FROM bank.bank_plans p WHERE o.plan=p.id AND p.id=$1::text::uuid AND p.user_id=$2 AND o.stage IN ('waiting','reserved','cancelling','submitting','review')
            AND EXISTS (SELECT 1 FROM bank.dated_bills b WHERE b.id=o.id AND b.sent_at IS NULL)
            RETURNING o.occurrence::int8",&[&plan,&user]).map_err(|e|pg(&e))
        })
    })?;
    if with(d.store(), |c| {
        c.query_one("SELECT EXISTS(SELECT 1 FROM bank.bank_orders o JOIN bank.bank_plans p ON p.id=o.plan JOIN bank.dated_bills b ON b.id=o.id WHERE p.id=$1::text::uuid AND p.user_id=$2 AND b.sent_at IS NOT NULL AND o.stage IN ('submitting','review'))",&[&plan,&user]).map(|r|r.get::<_,bool>(0)).map_err(|e|pg(&e))
    })? {
        return Err(unavailable());
    }
    let mut late = false;
    for row in &pending {
        let result = process(bank, d, user, &plan, row.get(0))?;
        match field(&result, "stage")? {
            "cancelled" => {}
            // A self-freeze can defer release of a reservation. A saved
            // stop is final if this reference has no outgoing move.
            "cancelling" => {
                let id = field(&result, "id")?;
                let state = d.t.partner.partner.as_ref().ok_or_else(unavailable)?.lock();
                state.sure()?;
                if state.book.by_key(&format!("dated-bill:{id}:pay")).is_some() {
                    return Err(unavailable());
                }
            }
            "accepted" | "on_way" | "arrived" | "returned" | "stopped" => late = true,
            _ => return Err(unavailable()),
        }
    }
    if late
        || (pending.is_empty()
            && with(d.store(), |c| {
                c.query_one("SELECT EXISTS(SELECT 1 FROM bank.bank_orders o JOIN bank.bank_plans p ON p.id=o.plan WHERE p.id=$1::text::uuid AND p.user_id=$2 AND o.stage<>'cancelled')",&[&plan,&user]).map(|r|r.get::<_,bool>(0)).map_err(|e|pg(&e))
            })?)
    {
        return Err(already_there());
    }
    list(d, user)
}
fn already_there() -> Refusal {
    super::refuse(
        "bank.partner_move_conflict",
        "The bank already received this payment. Check its receipt.",
    )
}
/// Somebody at the till got no answer in time and has paid another way. What never reached the shop is called off; what did comes back to them.
pub(super) fn elsewhere(bank: &Bank, d: &Deps<'_>, user: &str, id: &str) -> Result<Json, Refusal> {
    let plan = id.to_ascii_lowercase();
    with_lock(d.store(), "bank-pay", &plan, || {
        super::in_tx(d.store(), |c| {
            let now = d.now().0;
            // A refund of the same payment waits for this row too, so its dollars come back one way only.
            c.execute(
                "SELECT 1 FROM bank.shop_payments WHERE plan=$1::text::uuid AND user_id=$2 FOR UPDATE",
                &[&plan, &user],
            )
            .map_err(|e| pg(&e))?;
            // Whoever had the rupiah back from the shop already has their dollars.
            c.execute(
                "UPDATE bank.shop_payments s SET elsewhere_ms=$3 FROM bank.bank_orders o
                 WHERE s.plan=$1::text::uuid AND s.user_id=$2 AND o.plan=s.plan AND s.elsewhere_ms IS NULL
                 -- Their dollars are with the partner then, and nobody here can promise them back.
                 AND NOT s.straight
                 -- All of it is on its way back to them already.
                 AND s.came_ms IS NULL
                 AND (o.stage NOT IN ('arrived','cancelled','returned','stopped') AND o.due_ms+s.doubt_ms<=$3
                   OR o.stage='arrived' AND s.late_ms+$4::int8>$3)
                 AND NOT EXISTS(SELECT 1 FROM bank.shop_refunds f WHERE f.paid=o.id AND f.refused_ms IS NULL)",
                &[&plan, &user, &now, &TELLS_MS],
            )
            .map_err(|e| pg(&e))?;
            c.execute(
                "UPDATE bank.bank_orders o SET retry_ms=0 FROM bank.shop_payments s WHERE s.plan=o.plan AND s.plan=$1::text::uuid
                 AND s.user_id=$2 AND s.elsewhere_ms IS NOT NULL AND s.back_ms IS NULL AND o.stage NOT IN ('cancelled','returned','stopped')",
                &[&plan, &user],
            )
            .map_err(|e| pg(&e))
        })
    })?;
    process(Some(bank), d, user, &plan, 0)?;
    // What came back stands in the row only now.
    process(Some(bank), d, user, &plan, 0)
}
// A saved cancellation can predate the receipt for its reserve.
// Look only for the exact legs of one order in the lasting journal.
fn recover_cancelled(d: &Deps<'_>) -> Result<(), Refusal> {
    let rows = with(d.store(), |c| {
        c.query("SELECT o.id::text,o.plan::text,p.user_id,p.debit
        FROM bank.bank_orders o JOIN bank.bank_plans p ON p.id=o.plan
        JOIN bank.dated_bills b ON b.id=o.id AND b.sent_at IS NULL
        JOIN bank.partner_moves r ON r.key='dated-bill:'||o.id::text||':reserve'
        WHERE o.stage='cancelled' AND NOT EXISTS (
            SELECT 1 FROM bank.partner_moves m WHERE m.key IN ('dated-bill:'||o.id::text||':pay','dated-bill:'||o.id::text||':cancel'))
        ORDER BY o.retry_ms,o.id LIMIT 16",&[]).map_err(|e|pg(&e))
    })?;
    if rows.is_empty() {
        return Ok(());
    }
    let partner = d.t.partner.partner.as_ref().ok_or_else(unavailable)?;
    partner.refresh()?;
    for row in rows {
        let id: &str = row.get(0);
        let plan: &str = row.get(1);
        let user: &str = row.get(2);
        let amount = Amount::from_scaled(i128::from(row.get::<_, i64>(3)) * CENT);
        let observed = d.t.custody.observe(user);
        let custody = d.t.custody.observed(&observed);
        let result = with_lock(d.store(), "bank-pay", plan, || {
            let held = custody.bank_for(user).ok_or_else(unavailable)?;
            partner.lock().sure()?;
            let key = |leg: &str| format!("dated-bill:{id}:{leg}");
            let reserve = held.move_by_key(&key("reserve")).ok_or_else(unavailable)?;
            if held.move_by_key(&key("pay")).is_some() || held.move_by_key(&key("cancel")).is_some()
            {
                return Ok(());
            }
            let main = AccountRef::main(user, "USDC");
            if reserve.from != main
                || reserve.amount != amount
                || reserve.to.user_id != user
                || reserve.to.asset_id != "USDC"
                || crate::partner::door::set_aside_for(&reserve.to) != Some(id)
            {
                return Err(invalid());
            }
            held.move_(
                &MoveRequest {
                    key: key("cancel"),
                    from: reserve.to,
                    to: main,
                    amount,
                    payees: None,
                },
                d.now(),
            )?;
            Ok(())
        });
        if result.is_err() {
            with(d.store(), |c| {
                c.execute("UPDATE bank.bank_orders SET retry_ms=$2 WHERE id=$1::text::uuid AND stage='cancelled'",&[&id,&d.now().0]).map_err(|e|pg(&e))
            })?;
        }
    }
    Ok(())
}
/// Tells its owner, once, that a bill didn't go out. Only after the cancellation is final: until the bank has confirmed it, the money may
/// have left, and nobody should think of paying again. A notice that couldn't be sent is sent the next time around, under the same key.
fn tell_expired(d: &Deps<'_>) -> Result<(), Refusal> {
    let rows = with(d.store(), |c| {
        c.query("SELECT o.id::text,p.user_id,o.due_ms,o.expired_ms,floor(extract(epoch from b.set_up_at)*1000)::int8
        FROM bank.bank_orders o JOIN bank.bank_plans p ON p.id=o.plan JOIN bank.dated_bills b ON b.id=o.id AND b.user_id=p.user_id
        WHERE o.expired_ms IS NOT NULL AND NOT o.expiry_told AND o.stage='cancelled' ORDER BY o.expired_ms,o.id LIMIT 50",&[]).map_err(|e|pg(&e))
    })?;
    let mut out = Ok(());
    // One notice that doesn't get through holds up no other.
    for row in rows {
        let bill_id: String = row.get(0);
        let due: i64 = row.get(2);
        let told =
            d.t.notices()
                .bill_expired(&BillExpired {
                    bill_id: bill_id.clone(),
                    user_id: row.get(1),
                    scheduled: !immediate(due, row.get(4)),
                    due_at: Instant(due).iso(),
                    expired_at: Instant(row.get(3)).iso(),
                })
                .map_err(Refusal::Other)
                .and_then(|()| {
                    with(d.store(), |c| {
                        c.execute(
                            "UPDATE bank.bank_orders SET expiry_told=true WHERE id=$1::text::uuid",
                            &[&bill_id],
                        )
                        .map(|_| ())
                        .map_err(|e| pg(&e))
                    })
                });
        out = out.and(told);
    }
    out
}
pub(crate) fn run(bank: Option<&Bank>, d: &Deps<'_>) -> Result<(), Refusal> {
    let recovered = recover_cancelled(d);
    let now = d.now().0;
    let rows = with(d.store(), |c| {
        // First somebody who stands at a till, then whatever has waited longest, whoever is paid.
        let mut rows = c.query(&format!("SELECT p.id::text,p.user_id,o.occurrence::int8 FROM bank.bank_orders o JOIN bank.bank_plans p ON o.plan=p.id WHERE NOT o.wallet AND {GOING} AND o.retry_ms<=$1
        AND (p.monthly_zone IS NULL OR o.stage <> 'waiting' OR NOT EXISTS (
            SELECT 1 FROM bank.bank_orders prior WHERE prior.plan=o.plan AND prior.occurrence=o.occurrence-1
            AND prior.stage='waiting' AND prior.due_ms>$1::bigint-86400000))
        AND ($2 OR (o.stage='cancelling' OR (o.stage IN ('waiting','reserved','submitting') AND o.due_ms<=$1))
            AND EXISTS (SELECT 1 FROM bank.dated_bills b WHERE b.id=o.id AND b.sent_at IS NULL))
        ORDER BY (o.due_ms>$1-$3::int8 AND EXISTS (SELECT 1 FROM bank.shop_payments s WHERE s.plan=o.plan)) DESC,o.retry_ms,o.id LIMIT $4"),&[&now,&bank.is_some(),&TELLS_MS,&ROUND]).map_err(|e|pg(&e))?;
        // What has arrived comes after all of it. Only the partner can say that it came back.
        if bank.is_some() {
            let room = ROUND
                .saturating_sub(i64::try_from(rows.len()).unwrap_or(ROUND))
                .max(ARRIVED_AT_LEAST);
            rows.extend(c.query("SELECT p.id::text,p.user_id,o.occurrence::int8 FROM bank.bank_orders o JOIN bank.bank_plans p ON o.plan=p.id
                WHERE NOT o.wallet AND o.stage='arrived' AND o.retry_ms<=$1 ORDER BY o.retry_ms,o.id LIMIT $2",&[&now,&room]).map_err(|e|pg(&e))?);
        }
        Ok(rows)
    })?;
    for row in rows {
        let plan: &str = row.get(0);
        let occurrence: i64 = row.get(2);
        if process(bank, d, row.get(1), plan, occurrence).is_err() {
            // Preserve a newer claim. Even a row that cannot be updated
            // must not end this batch ahead of the next person.
            let _retry = with(d.store(), |c| {
                c.execute("UPDATE bank.bank_orders SET retry_ms=$3 WHERE plan=$1::text::uuid AND occurrence=$2::bigint AND retry_ms<=$4",
                    &[&plan, &occurrence, &now.saturating_add(RETRY_MS), &now]).map_err(|e|pg(&e))
            });
        }
    }
    // Give this month's payment first use of any money that just arrived.
    // A concurrent timer must also wait while that payment still needs it.
    let told = tell_expired(d);
    let from_wallets = bank.map_or(Ok(()), |bank| wallet::run(bank, d));
    super::monthly::advance(d)
        .and(recovered)
        .and(told)
        .and(from_wallets)
}
