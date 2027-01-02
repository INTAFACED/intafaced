use service_kit::http::{Fetch, HttpRequest};
use service_kit::json::{self, Json};
use service_kit::time::Instant;

use super::door::{Allowance, Way, way};
use super::{
    AccountRef, Balance, CardStep, Move, MoveRequest, MovesQuery, PARTNER_ID, Payment,
    PaymentRequest, TestPartner, refuse,
};
use crate::db::{Store, StoreError, with_client};
use crate::errors::Refusal;
use crate::transfers::ports::{LockState, SecurityLock};

/// A person's balances, and what their cards hold by its asset.
type All = (
    Vec<Balance>,
    std::collections::BTreeMap<String, service_kit::money::Amount>,
);

pub const LEDGER_CAUSES: [&str; 4] = ["person", "mismatch", "unfinished_proofs", "startup_setting"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FreezeReading {
    pub posting_enabled: bool,
    pub cause: Option<String>,
}

pub trait Freeze: Send + Sync {
    fn read(&self) -> Result<FreezeReading, String>;
}

pub struct NotWired;

impl Freeze for NotWired {
    fn read(&self) -> Result<FreezeReading, String> {
        Ok(FreezeReading {
            posting_enabled: false,
            cause: Some("not_wired".to_owned()),
        })
    }
}

pub struct LedgerFreeze {
    pub url: String,
    pub fetch: Box<dyn Fetch>,
}

impl Freeze for LedgerFreeze {
    fn read(&self) -> Result<FreezeReading, String> {
        let base = url::Url::parse(&self.url).map_err(|e| e.to_string())?;
        let health = base.join("/health").map_err(|e| e.to_string())?;
        let res = self
            .fetch
            .fetch(&HttpRequest {
                method: "GET".to_owned(),
                url: health.to_string(),
                headers: Vec::new(),
                body: None,
                timeout_ms: Some(2_000),
                refuse_redirect: false,
            })
            .map_err(|e| e.message)?;
        if !res.ok() {
            return Err(format!("svc-ledger /health answered {}", res.status));
        }
        let body = json::parse(&res.body).map_err(|e| e.message)?;
        if matches!(body.get("postingEnabled"), Some(Json::Bool(true))) {
            return Ok(FreezeReading {
                posting_enabled: true,
                cause: None,
            });
        }
        let cause = match body.get("frozenCause") {
            Some(Json::String(c)) if LEDGER_CAUSES.contains(&c.as_str()) => c.clone(),
            _ => "not_reported".to_owned(),
        };
        Ok(FreezeReading {
            posting_enabled: false,
            cause: Some(cause),
        })
    }
}

pub fn read_freeze(freeze: &dyn Freeze) -> FreezeReading {
    freeze.read().unwrap_or(FreezeReading {
        posting_enabled: false,
        cause: Some("unreadable".to_owned()),
    })
}

pub fn posting_frozen() -> Refusal {
    refuse(
        "bank.posting_frozen",
        "Money moves are paused across the platform right now. Nothing was sent or changed.",
    )
}

fn note(store: &Store, refused_by: &str, cause: &str, kind: &str) {
    if let Ok(pool) = store.pool() {
        let _ = with_client(pool, |c| {
            c.execute(
                "INSERT INTO bank.partner_refusal_counts (day, refused_by, cause, kind, count) \
                 VALUES ((now() AT TIME ZONE 'UTC')::date, $1, $2, $3, 1) \
                 ON CONFLICT (day, refused_by, cause, kind) DO UPDATE SET count = bank.partner_refusal_counts.count + 1",
                &[&refused_by, &cause, &kind],
            )?;
            Ok(())
        });
    }
}

pub fn assert_posting_enabled(
    freeze: &dyn Freeze,
    store: &Store,
    kind: &str,
    count: bool,
) -> Result<(), Refusal> {
    let reading = read_freeze(freeze);
    if reading.posting_enabled {
        return Ok(());
    }
    let cause = reading.cause.unwrap_or_else(|| "not_reported".to_owned());
    if count {
        note(store, "posting_freeze", &cause, kind);
    }
    Err(posting_frozen())
}

pub fn assert_stop_open(store: &Store, partner_id: &str, kind: &str) -> Result<(), Refusal> {
    stop_open(store, partner_id, kind).map_err(|(refusal, cause)| {
        note(store, "partner_stop", cause, kind);
        refusal
    })
}

/// Whether operations stopped this kind of move, for somebody who only looks. The refusal, and why.
fn stop_open(store: &Store, partner_id: &str, kind: &str) -> Result<(), (Refusal, &'static str)> {
    let read = store.pool().and_then(|pool| {
        with_client(pool, |c| {
            let rows = c.query(
                "SELECT stopped_kinds FROM bank.partner_stops WHERE partner_id = $1",
                &[&partner_id],
            )?;
            match rows.first() {
                None => Ok(Vec::new()),
                Some(r) => r
                    .try_get::<_, Vec<String>>(0)
                    .map_err(|e| StoreError::from(&e)),
            }
        })
    });
    stopped(read, kind)
}

fn stopped(
    read: Result<Vec<String>, StoreError>,
    kind: &str,
) -> Result<(), (Refusal, &'static str)> {
    Err(match read {
        Ok(kinds) if kinds.iter().any(|k| k == kind) => (
            refuse(
                "bank.partner_stopped",
                format!(
                    "Operations have stopped this kind of move ({kind}) at the partner for now. Nothing was sent or changed."
                ),
            ),
            "stopped",
        ),
        Ok(_) => return Ok(()),
        Err(_) => (
            refuse(
                "bank.partner_stop_unreadable",
                "Whether moves at the partner are stopped could not be read, so nothing was sent.",
            ),
            "unreadable",
        ),
    })
}

/// Remote decisions for just one operation by one owner. A long wait for a local
/// lock must lead to a new reading rather than using an old permission.
pub(crate) struct Observed {
    user: String,
    at: std::time::Instant,
    posting: Result<FreezeReading, String>,
    owner: Result<LockState, Refusal>,
}
impl Observed {
    pub(crate) fn current(&self) -> bool {
        self.at.elapsed() < std::time::Duration::from_secs(2)
    }
}
impl Freeze for Observed {
    fn read(&self) -> Result<FreezeReading, String> {
        if !self.current() {
            return Err("Read the posting state again".to_owned());
        }
        self.posting.clone()
    }
}
impl SecurityLock for Observed {
    fn read(&self, user: &str) -> Result<LockState, Refusal> {
        if self.user != user || !self.current() {
            return Err(super::partner_down());
        }
        self.owner.clone()
    }
}

pub struct Custody<'a> {
    pub partner: Option<&'a TestPartner>,
    pub freeze: &'a dyn Freeze,
    /// The owner's freeze and security lock.
    pub lock: &'a dyn SecurityLock,
    pub store: &'a Store,
}

pub struct Held<'a> {
    custody: &'a Custody<'a>,
    partner: &'a TestPartner,
}

impl<'a> Custody<'a> {
    pub(crate) fn observe(&self, user: &str) -> Observed {
        let at = std::time::Instant::now();
        let posting = self.freeze.read();
        let owner = self.lock.read(user);
        Observed {
            user: user.to_owned(),
            at,
            posting,
            owner,
        }
    }

    pub(crate) fn observed<'b>(&'b self, observed: &'b Observed) -> Custody<'b> {
        Custody {
            partner: self.partner,
            freeze: observed,
            lock: observed,
            store: self.store,
        }
    }

    /// The bank was read and holds no Spending for them. `bank_for` is also none while it can't say.
    pub(crate) fn surely_none_for(&self, user_id: &str) -> bool {
        self.partner.is_some_and(|partner| {
            let state = partner.lock();
            !state.down(user_id) && !state.holds_money_for(user_id)
        })
    }

    pub fn bank_for(&'a self, user_id: &str) -> Option<Held<'a>> {
        let partner = self.partner?;
        partner
            .lock()
            .board
            .read(user_id, |s| s.custody == "off")
            .then_some(Held {
                custody: self,
                partner,
            })
    }

    /// The bank was read, and nothing of theirs ever came to it.
    pub(crate) fn is_new(&self, user: &str) -> bool {
        self.surely_none_for(user)
            && self.partner.is_some_and(|partner| {
                partner
                    .lock()
                    .book
                    .holding(&AccountRef::main(user, "USDC"))
                    .is_none()
            })
    }

    /// Nothing of theirs lies in Spending: no coin, and no pot. False while the bank can't say, for then something may.
    pub(crate) fn rests_nothing_of(&self, user: &str) -> bool {
        self.partner.is_none_or(|partner| {
            let state = partner.lock();
            !state.down(user)
                && state.book.accounts().iter().all(|(account, held)| {
                    account.user_id != user || *held == service_kit::money::Amount::ZERO
                })
        })
    }

    /// What somebody new could pay with: nothing yet, and a whole day's room for it. What leaves their wallet counts for that day too.
    pub(crate) fn before_first(&self, user: &str, now: Instant) -> Result<Room, Refusal> {
        let partner = match self.partner {
            Some(partner) if self.is_new(user) => partner,
            _ => return Err(super::partner_down()),
        };
        Ok(Room {
            bills: super::fixed(super::DAILY_BILLS),
            day: partner.smaller_room(user, super::fixed(super::DAILY_SEND), now)?,
            free: service_kit::money::Amount::ZERO,
        })
    }
}

/// What a payment has to fit into at this moment.
pub(crate) struct Room {
    /// What can still be set aside for bills.
    pub bills: service_kit::money::Amount,
    /// What can still leave within a day.
    pub day: service_kit::money::Amount,
    /// What lies there and nothing else holds.
    pub free: service_kit::money::Amount,
}

impl Held<'_> {
    pub(crate) fn room(&self, user: &str, now: Instant) -> Result<Room, Refusal> {
        Ok(Room {
            bills: self.bill_room(user, now)?,
            day: self.day_room(user, now)?,
            free: self.free_now(&AccountRef::main(user, "USDC"), now)?,
        })
    }

    pub fn down(&self, user_id: &str) -> bool {
        self.partner.switches(user_id).down
    }

    pub fn label(&self) -> &'static str {
        super::label()
    }

    pub fn move_(&self, req: &MoveRequest, now: Instant) -> Result<Move, Refusal> {
        assert_stop_open(self.custody.store, PARTNER_ID, "bank_move")?;
        assert_posting_enabled(self.custody.freeze, self.custody.store, "bank_move", true)?;
        self.leave(req, Allowance::Daily, now)
    }

    pub(crate) fn pay_dated(
        &self,
        tx: &mut postgres::Transaction<'_>,
        req: &MoveRequest,
        reserve: Option<&MoveRequest>,
        now: Instant,
        allowance: Allowance,
    ) -> Result<Move, Refusal> {
        // The plan and the dispatch transaction can already occupy both connections.
        let kinds = tx
            .query_opt(
                "SELECT stopped_kinds FROM bank.partner_stops WHERE partner_id=$1",
                &[&PARTNER_ID],
            )
            .and_then(|row| row.map_or_else(|| Ok(Vec::new()), |row| row.try_get(0)))
            .map_err(|e| StoreError::from(&e));
        stopped(kinds, "bank_move").map_err(|(e, _)| e)?;
        assert_posting_enabled(self.custody.freeze, self.custody.store, "bank_move", true)?;
        let Some(first) = reserve else {
            return self.leave(req, allowance, now);
        };
        let user = &req.from.user_id;
        if first.from != AccountRef::main(user, &req.from.asset_id)
            || first.to != req.from
            || first.amount != req.amount
        {
            return Err(super::partner_down());
        }
        for leg in [first, req] {
            self.partner.ask_the_owner(
                self.custody.lock,
                &leg.key,
                way(&leg.from, &leg.to),
                user,
            )?;
        }
        self.partner.within_the_shared_day(
            user,
            now,
            |bank| bank.dated_takes(first, req, allowance, now),
            |bank| {
                // Another payment could have taken room while asking the shared day.
                bank.dated_takes(first, req, allowance, now)?;
                bank.move_out(first, Allowance::Daily, now)?;
                bank.move_out(req, allowance, now)
            },
        )
    }

    /// To a place of the owner's own outside the bank, a trading account for example: everything is asked but the day's allowance.
    pub fn move_to_own(&self, req: &MoveRequest, now: Instant) -> Result<Move, Refusal> {
        assert_stop_open(self.custody.store, PARTNER_ID, "bank_move")?;
        assert_posting_enabled(self.custody.freeze, self.custody.store, "bank_move", true)?;
        self.leave(req, Allowance::Own, now)
    }

    fn leave(
        &self,
        req: &MoveRequest,
        allowance: Allowance,
        now: Instant,
    ) -> Result<Move, Refusal> {
        self.partner.ask_the_owner(
            self.custody.lock,
            &req.key,
            way(&req.from, &req.to),
            &req.from.user_id,
        )?;
        let moved = self.partner.within_the_shared_day(
            &req.from.user_id,
            now,
            |bank| bank.move_takes(req, allowance, now),
            |bank| bank.move_out(req, allowance, now),
        )?;
        if way(&moved.from, &moved.to) == Way::Back || super::door::came_back(&moved).is_some() {
            self.partner.report_returns(&moved.to.user_id, now);
        }
        Ok(moved)
    }

    /// The quote says how much can still be set aside for bills. Dispatch checks again under the partner lock.
    pub(crate) fn bill_room(
        &self,
        user: &str,
        now: Instant,
    ) -> Result<service_kit::money::Amount, Refusal> {
        let bank = self.partner.lock();
        bank.known(user)?;
        let daily = super::fixed(super::DAILY_BILLS);
        let used = bank.left_lately(user, "USDC", Way::SetAside, now)?;
        super::sub(daily, used.min(daily))
    }

    /// The room for what goes within a day. The card and everything else that leaves share it.
    pub(crate) fn day_room(
        &self,
        user: &str,
        now: Instant,
    ) -> Result<service_kit::money::Amount, Refusal> {
        let left = self.partner.lock().day_left(user, "USDC", now)?;
        match left {
            Some(own) => self.partner.smaller_room(user, own, now),
            None => Ok(service_kit::money::Amount::ZERO),
        }
    }

    /// Whether what leaves the wallet counts for that day too.
    pub(crate) fn shares_its_day(&self) -> bool {
        self.partner.shares_its_day()
    }

    /// Asked before a transfer for now is written down, so that a refusal leaves nothing behind. The move itself asks again.
    pub(crate) fn fits_now(
        &self,
        user: &str,
        amount: service_kit::money::Amount,
        now: Instant,
    ) -> Result<(), Refusal> {
        let main = AccountRef::main(user, "USDC");
        self.partner
            .lock()
            .within_today(&main, Way::Away, amount, now)?;
        self.partner.fits_the_shared_day(user, amount, now)
    }

    pub(crate) fn shared_room(
        &self,
        user: &str,
        now: Instant,
    ) -> Result<Option<super::day::DayRoom>, Refusal> {
        self.partner.lock().known(user)?;
        self.partner.shared_room(user, now)
    }

    /// The bank's own rolling window.
    pub(crate) fn room_from(
        &self,
        user: &str,
        way: Way,
        amount: service_kit::money::Amount,
        now: Instant,
    ) -> Result<Instant, Refusal> {
        self.partner
            .lock()
            .room_from(&AccountRef::main(user, "USDC"), way, amount, now)
    }

    /// What a card may take this moment, or `None` when nobody knows.
    pub fn card_free(
        &self,
        user_id: &str,
        asset_id: &str,
        now: Instant,
    ) -> Option<service_kit::money::Amount> {
        self.partner.lock().card_available(user_id, asset_id, now)
    }

    /// Whether a card could take anything this moment, asked without taking it.
    pub fn card_may_hold(&self, user_id: &str) -> Result<(), Refusal> {
        const KIND: &str = "card_hold";
        stop_open(self.custody.store, PARTNER_ID, KIND).map_err(|(refusal, _)| refusal)?;
        assert_posting_enabled(self.custody.freeze, self.custody.store, KIND, false)?;
        self.partner
            .ask_the_owner(self.custody.lock, "", Way::Away, user_id)
    }

    /// One step of a card's purchase. Only the hold asks whether money may leave.
    pub fn card_move(
        &self,
        key: &str,
        step: CardStep,
        user_id: &str,
        asset_id: &str,
        amount: service_kit::money::Amount,
        now: Instant,
    ) -> Result<(), Refusal> {
        let kind = match step {
            CardStep::Hold => "card_hold",
            CardStep::Capture => "card_capture",
            CardStep::Release => "card_release",
            CardStep::Refund => "card_refund",
        };
        assert_stop_open(self.custody.store, PARTNER_ID, kind)?;
        assert_posting_enabled(self.custody.freeze, self.custody.store, kind, true)?;
        self.partner
            .card_step(self.custody.lock, key, step, user_id, asset_id, amount, now)
    }

    pub fn send_out(&self, req: &super::SendOutRequest, now: Instant) -> Result<Move, Refusal> {
        assert_stop_open(self.custody.store, PARTNER_ID, "bank_move")?;
        assert_posting_enabled(self.custody.freeze, self.custody.store, "bank_move", true)?;
        self.partner
            .ask_the_owner(self.custody.lock, &req.key, Way::Away, &req.from.user_id)?;
        self.partner.within_the_shared_day(
            &req.from.user_id,
            now,
            |bank| {
                let fee_key = super::fee_key(&req.key);
                let parts = [(req.key.as_str(), req.amount), (&fee_key, req.fee)];
                bank.takes(&req.from, Way::Away, &parts, now)
            },
            |bank| bank.send_out(req, now),
        )
    }

    pub fn send_out_fee(&self, user_id: &str) -> Option<service_kit::money::Amount> {
        self.partner.lock().send_out_fee(user_id)
    }

    pub fn free_now(
        &self,
        account: &AccountRef,
        now: Instant,
    ) -> Result<service_kit::money::Amount, Refusal> {
        self.partner.lock().free_now(account, now)
    }

    pub fn billers(
        &self,
        user_id: &str,
        query: &str,
    ) -> Result<Vec<(&'static str, &'static str, &'static str, &'static str)>, Refusal> {
        self.partner.lock().billers(user_id, query)
    }

    pub fn pay(&self, req: &PaymentRequest, now: Instant) -> Result<Payment, Refusal> {
        assert_stop_open(self.custody.store, PARTNER_ID, "bank_move")?;
        assert_posting_enabled(self.custody.freeze, self.custody.store, "bank_move", true)?;
        self.partner
            .ask_the_owner(self.custody.lock, &req.key, Way::Away, &req.from.user_id)?;
        self.partner.within_the_shared_day(
            &req.from.user_id,
            now,
            |bank| bank.takes(&req.from, Way::Away, &[(&req.key, req.amount)], now),
            |bank| bank.pay(req, now),
        )
    }

    pub fn balance(&self, account: &AccountRef, now: Instant) -> Balance {
        self.partner.lock().report(account, now)
    }

    pub fn balances(&self, user_id: &str, now: Instant) -> Vec<Balance> {
        self.partner.lock().balances(user_id, now)
    }

    /// The same, and what open purchases hold beside it by its asset. One look, so that a purchase in between is in it once.
    pub fn balances_and_cards(&self, user_id: &str, now: Instant) -> Result<All, Refusal> {
        let mut state = self.partner.lock();
        Ok((state.balances(user_id, now), state.on_cards(user_id)?))
    }

    pub fn limits(
        &self,
        user_id: &str,
        asset_id: &str,
        now: Instant,
    ) -> Result<super::SendLimits, Refusal> {
        self.partner.lock().limits(user_id, asset_id, now)
    }

    pub fn purchase_holds(
        &self,
        user_id: &str,
        now: Instant,
    ) -> Result<Option<super::desks::Holds>, Refusal> {
        self.partner.lock().purchase_holds(user_id, now)
    }

    pub fn open_currency(
        &self,
        user_id: &str,
        asset_id: &str,
        now: Instant,
    ) -> Result<Balance, Refusal> {
        self.partner.lock().open_currency(user_id, asset_id, now)
    }

    pub(crate) fn paid_early(&self, key: &str) -> bool {
        self.partner.lock().book.early_payments.contains(key)
    }
    pub fn move_by_key(&self, key: &str) -> Option<Move> {
        self.partner.lock().book.by_key(key).cloned()
    }

    pub fn moves(&self, user_id: &str, q: &MovesQuery) -> Vec<Move> {
        self.partner.lock().moves(user_id, q)
    }

    pub fn passed_until(
        &self,
        user_id: &str,
        moments: &[Instant],
    ) -> Result<Vec<std::collections::BTreeMap<String, super::past::Passed>>, Refusal> {
        self.partner.lock().passed_until(user_id, moments)
    }

    pub fn record(&self, user_id: &str) -> Vec<Move> {
        self.partner.lock().book.person(user_id).to_vec()
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;
    use service_kit::http::{FetchError, HttpResponse};

    struct Answer(Result<(u16, &'static str), &'static str>);

    impl Fetch for Answer {
        fn fetch(&self, req: &HttpRequest) -> Result<HttpResponse, FetchError> {
            assert_eq!(req.url, "http://ledger:4001/health");
            assert_eq!(req.timeout_ms, Some(2_000));
            self.0
                .map(|(status, body)| HttpResponse {
                    status,
                    body: body.to_owned(),
                })
                .map_err(|m| FetchError {
                    message: m.to_owned(),
                })
        }
    }

    fn reading(answer: Result<(u16, &'static str), &'static str>) -> FreezeReading {
        read_freeze(&LedgerFreeze {
            url: "http://ledger:4001/some/path".to_owned(),
            fetch: Box::new(Answer(answer)),
        })
    }

    #[test]
    fn the_freeze_reads_svc_ledgers_health_and_anything_else_is_frozen() {
        assert!(reading(Ok((200, r#"{"postingEnabled":true}"#))).posting_enabled);
        let frozen = |a| reading(a).cause.unwrap();
        assert_eq!(
            frozen(Ok((
                200,
                r#"{"postingEnabled":false,"frozenCause":"mismatch"}"#
            ))),
            "mismatch"
        );
        assert_eq!(
            frozen(Ok((
                200,
                r#"{"postingEnabled":false,"frozenCause":"made_up"}"#
            ))),
            "not_reported"
        );
        assert_eq!(
            frozen(Ok((200, r#"{"postingEnabled":"yes"}"#))),
            "not_reported"
        );
        assert_eq!(
            frozen(Ok((503, r#"{"postingEnabled":true}"#))),
            "unreadable"
        );
        assert_eq!(frozen(Ok((200, "not json"))), "unreadable");
        assert_eq!(frozen(Err("fetch failed")), "unreadable");
        assert_eq!(read_freeze(&NotWired).cause.as_deref(), Some("not_wired"));
    }
}
