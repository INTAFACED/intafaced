//! The other half of a person's day. What leaves Spending is counted here by the bank, and what leaves their wallet by svc-money, which also counts
//! both together. Whoever is connected to it asks it before money leaves, and the smaller of the two always counts: the bank's own limit holds
//! whatever is said there, and no answer is never "no limit". Not connected, everything is as the bank alone decides it.
//!
//! Confirmed moves replay from the bank book. Until the move commits, the journal keeps
//! the number of the attempt so a restarted worker can release it under the original name.
mod attempts;
mod retry;
use std::collections::HashMap;
use std::sync::{Mutex, PoisonError};

use service_kit::http::{Fetch, HttpRequest};
use service_kit::json::{self, Json};
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::s2s::CallSigner;
use service_kit::time::Instant;

use super::door::{OVER_THE_DAY, Way};
use super::{State, TestPartner, partner_down, refuse};
use crate::errors::Refusal;

/// A card waits for this answer at the till.
const ASK_MS: u64 = 500;
const KEPT_MS: i64 = 2 * 86_400_000;
/// So many tries of one move can come back whole within a day before its name is worn out.
const TRIES: u32 = 40;
/// svc-money counts in millionths, the bank finer.
const UNIT: i128 = 1_000_000_000_000;

/// What left by one move, and what of it has come back.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Went {
    pub key: String,
    pub way: Way,
    pub amount: Amount,
    pub back: Amount,
}

impl Went {
    /// What left is counted up to the next millionth, and a part that came back down to it: no rounding ever makes room.
    pub(crate) fn new(key: &str, way: Way, amount: Amount, back: Amount) -> Result<Went, Refusal> {
        let whole = back == amount;
        let amount = millionths(amount, true)?;
        Ok(Went {
            key: key.to_owned(),
            way,
            amount,
            back: if whole {
                amount
            } else {
                millionths(back, false)?
            },
        })
    }
}

fn millionths(amount: Amount, up: bool) -> Result<Amount, Refusal> {
    let scaled = amount.scaled();
    let rest = scaled.checked_rem(UNIT).ok_or_else(partner_down)?;
    let down = scaled.checked_sub(rest).ok_or_else(partner_down)?;
    let units = if up && rest > 0 {
        down.checked_add(UNIT).ok_or_else(partner_down)?
    } else {
        down
    };
    Ok(Amount::from_scaled(units))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Answer {
    Yes,
    No {
        left: Option<Amount>,
    },
    /// All of it came back under this name. Another try takes another one.
    Over,
    /// A read-only search reached the first unused name.
    Missing,
}
/// It said nothing that can be used.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Silent;

pub(crate) struct Take<'a> {
    pub user: &'a str,
    pub name: &'a str,
    pub amount: Amount,
    pub bill: bool,
    /// It has left already, so it is counted and not judged.
    pub happened: bool,
    pub lookup: bool,
}

/// A read of svc-money's rolling day. Each release adds to the room before it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct DayRoom {
    left: Amount,
    frees: Vec<(Instant, Amount)>,
}

impl DayRoom {
    /// No time is promised if even all known releases fall short.
    pub(crate) fn opens(&self, amount: Amount, now: Instant) -> Option<Instant> {
        let mut room = self.left;
        if room >= amount {
            return Some(now);
        }
        for &(at, more) in &self.frees {
            room = room.checked_add(more)?;
            if room >= amount {
                return Some(at.max(now));
            }
        }
        None
    }
}

pub(crate) trait SharedDay: Send + Sync {
    fn take(&self, what: &Take<'_>) -> Result<Answer, Silent>;
    /// `amount`: all of it that has come back so far.
    fn back(&self, user: &str, name: &str, amount: Amount) -> Result<(), Silent>;
    /// What of the day is left. `None`: there is no limit there.
    fn left(&self, user: &str) -> Result<Option<DayRoom>, Silent>;
}

#[derive(Debug, Clone, Copy)]
struct Told {
    attempt: i64,
    tries: u32,
    counted: bool,
    back: Amount,
    at: Instant,
}

pub(crate) struct Day {
    there: Box<dyn SharedDay>,
    work: Mutex<retry::Work>,
    released: std::sync::Condvar,
    told: Mutex<HashMap<String, Told>>,
}

fn name(key: &str, tries: u32) -> String {
    if tries == 0 {
        key.to_owned()
    } else {
        format!("{key}~{tries}")
    }
}

fn over(left: Option<Amount>) -> Refusal {
    let left = left.map_or_else(String::new, |left| {
        format!("{} USD can still leave today. ", format_amount(left))
    });
    refuse(
        OVER_THE_DAY,
        format!(
            "{left}Your card, bank, links and wallet share one limit for 24 hours. Nothing was sent."
        ),
    )
}

fn unavailable() -> Refusal {
    refuse(
        "bank.extra_controls_unavailable",
        "What may still leave today can't be read right now. Nothing was sent. Try again in a minute.",
    )
}

impl std::fmt::Debug for Day {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Day")
    }
}

impl Day {
    pub(crate) fn new(there: Box<dyn SharedDay>) -> Day {
        Day {
            there,
            work: Mutex::default(),
            released: std::sync::Condvar::new(),
            told: Mutex::new(HashMap::new()),
        }
    }

    fn told(&self, key: &str) -> Option<Told> {
        self.told
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(key)
            .copied()
    }

    fn keep(&self, key: &str, told: Told) {
        let mut all = self.told.lock().unwrap_or_else(PoisonError::into_inner);
        all.retain(|_, t| t.at.0 > told.at.0.saturating_sub(KEPT_MS));
        // A delayed take or partial return cannot undo a later answer.
        if let Some(old) = all.get(key)
            && (old.tries, old.counted, old.back) > (told.tries, told.counted, told.back)
        {
            return;
        }
        all.insert(key.to_owned(), told);
    }

    /// Asks under the first name of this move that isn't used up. `None`: it was refused, and this much of the day is left.
    fn take(
        &self,
        user: &str,
        what: &Went,
        partner: Option<&TestPartner>,
        now: Instant,
    ) -> Result<Result<(), Option<Amount>>, Silent> {
        let happened = partner.is_none();
        let first = self.told(&what.key).map_or(0, |t| t.tries);
        // Once fully returned, finding the successful attempt must never
        // create a fresh reservation, even after repeated restarts.
        let lookup = happened && what.back == what.amount;
        for tries in first..first.saturating_add(TRIES) {
            let attempt = match partner {
                Some(p) => p.start_attempt(user, what, tries)?,
                None => 0,
            };
            let answer = self
                .there
                .take(&Take {
                    user,
                    name: &name(&what.key, tries),
                    amount: what.amount,
                    bill: what.way == Way::SetAside,
                    happened,
                    lookup,
                })
                .inspect_err(|_| {
                    if !happened {
                        self.remember(user, what, tries, attempt);
                    }
                })?;
            if let Some(p) = partner
                && answer != Answer::Yes
            {
                p.end_attempt(&what.key, attempt)?;
            }
            match answer {
                Answer::Over => continue,
                Answer::Missing if !lookup => return Err(Silent),
                Answer::No { left } => return Ok(Err(left)),
                Answer::Yes | Answer::Missing => {
                    self.keep(
                        &what.key,
                        Told {
                            tries,
                            attempt,
                            counted: true,
                            back: if answer == Answer::Missing {
                                what.amount
                            } else {
                                Amount::ZERO
                            },
                            at: now,
                        },
                    );
                    return Ok(Ok(()));
                }
            }
        }
        Err(Silent)
    }

    /// Tells what the book holds and svc-money doesn't know from here yet.
    fn tell(&self, user: &str, went: &Went, now: Instant) -> Result<(), Silent> {
        let mut told = self.told(&went.key);
        if !told.is_some_and(|t| t.counted) {
            // It has left, so there is no "no" to it.
            if self.take(user, went, None, now)?.is_err() {
                return Err(Silent);
            }
            told = self.told(&went.key);
        }
        let current = told.filter(|t| t.counted).ok_or(Silent)?;
        if current.back >= went.back {
            return Ok(());
        }
        let tries = current.tries;
        self.there.back(user, &name(&went.key, tries), went.back)?;
        self.keep(
            &went.key,
            Told {
                tries,
                attempt: current.attempt,
                counted: true,
                back: went.back,
                at: now,
            },
        );
        Ok(())
    }

    /// Everything that is asked for, or nothing of it.
    fn ask(
        &self,
        partner: &TestPartner,
        user: &str,
        asks: &[Went],
        before: &[Went],
        now: Instant,
    ) -> Result<(), Refusal> {
        for went in before {
            self.tell(user, went, now).map_err(|Silent| unavailable())?;
        }
        for (i, what) in asks.iter().enumerate() {
            let no = match self.take(user, what, Some(partner), now) {
                Ok(Ok(())) => continue,
                Ok(Err(left)) => over(left),
                Err(Silent) => unavailable(),
            };
            self.undo(partner, user, asks.get(..i).unwrap_or_default(), now);
            return Err(no);
        }
        Ok(())
    }

    fn undo(&self, partner: &TestPartner, user: &str, asks: &[Went], now: Instant) {
        for what in asks {
            if let Some(told) = self.told(&what.key).filter(|t| t.counted)
                && !self.give_back(
                    partner,
                    user,
                    &what.key,
                    (told.tries, told.attempt),
                    what.amount,
                    now,
                )
            {
                self.remember(user, what, told.tries, told.attempt);
            }
        }
    }
}

impl TestPartner {
    /// `plan` says what this takes from the day, and `go` makes the move. The shared count is asked in between, while nobody waits for the book.
    /// `plan` names nothing where the bank refuses by itself or has made the move already: `go` says so then.
    pub(super) fn within_the_shared_day<T>(
        &self,
        user: &str,
        now: Instant,
        plan: impl Fn(&mut State) -> Result<Vec<Went>, Refusal>,
        go: impl FnOnce(&mut State) -> Result<T, Refusal>,
    ) -> Result<T, Refusal> {
        let Some(day) = &self.day else {
            return go(&mut self.lock());
        };
        let (asks, before, _claim) = loop {
            let mut state = self.lock();
            let asks = plan(&mut state)?;
            if asks.is_empty() {
                return go(&mut state);
            }
            // Plan and claim under the same book lock. A duplicate waits
            // outside that lock and reads the completed move before retrying.
            let keys = asks.iter().map(|w| w.key.clone()).collect();
            if let Ok(claim) = day.claim(keys) {
                break (asks, state.went(user, now)?, claim);
            }
            drop(state);
            day.wait_for(&asks)?;
        };
        day.ask(self, user, &asks, &before, now)?;
        let done = {
            let mut state = self.lock();
            for what in &asks {
                if let Some(told) = day.told(&what.key) {
                    state.book.day_claims.insert(what.key.clone(), told.attempt);
                }
            }
            let answer = go(&mut state);
            state.book.day_claims.clear();
            answer
        };
        if done.is_err() {
            let never: Vec<Went> = {
                let state = self.lock();
                // While nobody knows whether it was written down, it stays counted.
                if state.sure().is_err() {
                    for what in &asks {
                        if let Some(told) = day.told(&what.key) {
                            day.remember(user, what, told.tries, told.attempt);
                        }
                    }
                    Vec::new()
                } else {
                    asks.into_iter()
                        .filter(|w| state.book.by_key(&w.key).is_none())
                        .collect()
                }
            };
            day.undo(self, user, &never, now);
        }
        done
    }

    pub(crate) fn shares_its_day(&self) -> bool {
        self.day.is_some()
    }

    // Snapshot the book, then talk to the counter outside the book lock.
    fn report_day(
        &self,
        day: &Day,
        user: &str,
        now: Instant,
        returns_only: bool,
    ) -> Result<(), Refusal> {
        let recent = {
            let state = self.lock();
            state.sure()?;
            state.went(user, now)?
        };
        for went in recent {
            if !returns_only || went.back > Amount::ZERO {
                day.tell(user, &went, now).map_err(|Silent| unavailable())?;
            }
        }
        Ok(())
    }

    /// A return is final here even during a service interruption. The next
    /// quote or purchase repeats anything still unconfirmed.
    pub(super) fn report_returns(&self, user: &str, now: Instant) {
        if let Some(day) = &self.day
            && self.report_day(day, user, now, true).is_err()
        {
            day.returns(user);
        }
    }

    /// The smaller of the bank's own room and the shared one. Without an answer nobody knows it.
    pub(crate) fn smaller_room(
        &self,
        user: &str,
        own: Amount,
        now: Instant,
    ) -> Result<Amount, Refusal> {
        Ok(self
            .shared_room(user, now)?
            .map_or(own, |room| room.left.min(own)))
    }

    pub(super) fn shared_room(&self, user: &str, now: Instant) -> Result<Option<DayRoom>, Refusal> {
        let Some(day) = &self.day else {
            return Ok(None);
        };
        self.report_day(day, user, now, false)?;
        day.there.left(user).map_err(|Silent| unavailable())
    }

    /// Asked before something is written down. The move itself asks again, and only then it is counted.
    pub(super) fn fits_the_shared_day(
        &self,
        user: &str,
        amount: Amount,
        now: Instant,
    ) -> Result<(), Refusal> {
        let left = self.smaller_room(user, amount, now)?;
        if left >= amount {
            return Ok(());
        }
        Err(over(Some(left)))
    }
}

/// `SharedDay` over the network.
pub struct MoneyHttp {
    base: String,
    signer: CallSigner,
    fetch: Box<dyn Fetch>,
}

impl MoneyHttp {
    pub fn new(base: &str, signer: CallSigner, fetch: Box<dyn Fetch>) -> MoneyHttp {
        MoneyHttp {
            base: base.trim_end_matches('/').to_owned(),
            signer,
            fetch,
        }
    }

    fn post(&self, path: &str, body: &Json) -> Result<(u16, Json), Silent> {
        let body = body.compact();
        let mut headers = self
            .signer
            .sign(&body, "POST", path, "application/json")
            .map_err(|_| Silent)?;
        headers.push(("content-type".to_owned(), "application/json".to_owned()));
        let res = self
            .fetch
            .fetch(&HttpRequest {
                method: "POST".to_owned(),
                url: format!("{}{path}", self.base),
                headers,
                body: Some(body),
                timeout_ms: Some(ASK_MS),
                refuse_redirect: true,
            })
            .map_err(|_| Silent)?;
        let said = json::parse(&res.body).map_err(|_| Silent)?;
        Ok((res.status, said))
    }
}

fn text<'j>(j: &'j Json, key: &str) -> Option<&'j str> {
    match j.get(key) {
        Some(Json::String(s)) => Some(s),
        _ => None,
    }
}

/// `limited` and `left`, as both answers say it. Anything else is no answer.
fn left_of(j: &Json) -> Result<Option<Amount>, Silent> {
    match (j.get("limited"), text(j, "left")) {
        (Some(Json::Bool(false)), None) => Ok(None),
        (Some(Json::Bool(true)), Some(left)) => parse_amount(left).map(Some).map_err(|_| Silent),
        _ => Err(Silent),
    }
}

fn said(user: &str, name: &str, amount: Amount) -> Vec<(String, Json)> {
    vec![
        ("userId".to_owned(), Json::str(user)),
        ("key".to_owned(), Json::str(name)),
        ("asset".to_owned(), Json::str("USDC")),
        ("amount".to_owned(), Json::str(format_amount(amount))),
    ]
}

impl SharedDay for MoneyHttp {
    fn take(&self, what: &Take<'_>) -> Result<Answer, Silent> {
        let mut body = said(what.user, what.name, what.amount);
        body.push((
            "counts".to_owned(),
            Json::str(if what.bill { "bill" } else { "day" }),
        ));
        body.push(("happened".to_owned(), Json::Bool(what.happened)));
        if what.lookup {
            body.push(("lookup".to_owned(), Json::Bool(true)));
        }
        let (status, answer) = self.post("/s2s/v1/day/take", &Json::Object(body))?;
        match (status, answer.get("ok")) {
            (200, Some(Json::Bool(true))) => Ok(Answer::Yes),
            (200, Some(Json::Bool(false))) => Ok(Answer::No {
                left: left_of(&answer)?,
            }),
            (409, _) if text(&answer, "code") == Some("money.over") => Ok(Answer::Over),
            (404, _) if what.lookup && text(&answer, "code") == Some("money.not_found") => {
                Ok(Answer::Missing)
            }
            _ => Err(Silent),
        }
    }

    fn back(&self, user: &str, name: &str, amount: Amount) -> Result<(), Silent> {
        let (status, answer) =
            self.post("/s2s/v1/day/back", &Json::Object(said(user, name, amount)))?;
        match (status, answer.get("ok")) {
            (200, Some(Json::Bool(true))) => Ok(()),
            _ => Err(Silent),
        }
    }

    fn left(&self, user: &str) -> Result<Option<DayRoom>, Silent> {
        let (status, answer) = self.post(
            "/s2s/v1/day/read",
            &Json::obj([("userId", Json::str(user)), ("asset", Json::str("USDC"))]),
        )?;
        if status != 200 {
            return Err(Silent);
        }
        let day = answer.get("day").ok_or(Silent)?;
        let Some(left) = left_of(day)? else {
            return Ok(None);
        };
        let Some(Json::Array(rows)) = day.get("frees") else {
            return Err(Silent);
        };
        let mut frees = Vec::with_capacity(rows.len());
        for row in rows {
            let from = service_kit::time::zod_datetime(text(row, "from").ok_or(Silent)?, false)
                .ok_or(Silent)?;
            let more = parse_amount(text(row, "amount").ok_or(Silent)?).map_err(|_| Silent)?;
            if more <= Amount::ZERO {
                return Err(Silent);
            }
            frees.push((from, more));
        }
        frees.sort_unstable_by_key(|r| r.0);
        Ok(Some(DayRoom { left, frees }))
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::panic, reason = "a test")]
    use std::collections::BTreeMap;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    use service_kit::http::{FetchError, HttpResponse};

    use super::*;
    use crate::partner::{CardStep, Funding};
    use crate::transfers::ports::MemoryIdentity;

    const T: Instant = Instant(1_700_000_000_000);

    fn amt(s: &str) -> Amount {
        parse_amount(s).unwrap()
    }

    /// svc-money as its contract says it, in memory.
    #[derive(Default)]
    struct Count {
        rows: Mutex<BTreeMap<String, (Amount, Amount)>>,
        wallet: Mutex<Amount>,
        unlimited: AtomicBool,
        silent: AtomicBool,
        takes: AtomicUsize,
    }
    impl Count {
        fn sum(&self) -> Amount {
            let units = self
                .rows
                .lock()
                .unwrap()
                .values()
                .map(|(amount, back)| amount.scaled() - back.scaled())
                .sum();
            Amount::from_scaled(units)
        }
        fn room(&self) -> Amount {
            let used = self.sum().scaled() + self.wallet.lock().unwrap().scaled();
            Amount::from_scaled((amt("1000").scaled() - used).max(0))
        }
        fn heard(&self) -> Result<(), Silent> {
            if self.silent.load(Ordering::SeqCst) {
                Err(Silent)
            } else {
                Ok(())
            }
        }
    }
    impl SharedDay for Arc<Count> {
        fn take(&self, what: &Take<'_>) -> Result<Answer, Silent> {
            self.heard()?;
            self.takes.fetch_add(1, Ordering::SeqCst);
            if let Some((amount, back)) = self.rows.lock().unwrap().get(what.name) {
                assert_eq!(*amount, what.amount, "one name is one amount");
                return Ok(if back == amount {
                    Answer::Over
                } else {
                    Answer::Yes
                });
            }
            if what.lookup {
                return Ok(Answer::Missing);
            }
            let left = self.room();
            if !what.happened && !self.unlimited.load(Ordering::SeqCst) && what.amount > left {
                return Ok(Answer::No { left: Some(left) });
            }
            self.rows
                .lock()
                .unwrap()
                .insert(what.name.to_owned(), (what.amount, Amount::ZERO));
            Ok(Answer::Yes)
        }
        fn back(&self, _user: &str, name: &str, amount: Amount) -> Result<(), Silent> {
            self.heard()?;
            let mut rows = self.rows.lock().unwrap();
            let row = rows.entry(name.to_owned()).or_insert((amount, amount));
            row.1 = row.1.max(amount);
            Ok(())
        }
        fn left(&self, _user: &str) -> Result<Option<DayRoom>, Silent> {
            self.heard()?;
            Ok((!self.unlimited.load(Ordering::SeqCst)).then(|| DayRoom {
                left: self.room(),
                frees: vec![],
            }))
        }
    }

    fn with(count: &Arc<Count>) -> TestPartner {
        let p = TestPartner::new().unwrap();
        p.lock()
            .fund(
                "ada",
                &Funding {
                    fund_id: "f".to_owned(),
                    asset_id: "USDC".to_owned(),
                    amount: amt("5000"),
                },
                T,
            )
            .unwrap();
        p.with_day(Box::new(Arc::clone(count)))
    }

    fn step(p: &TestPartner, step: CardStep, id: &str, amount: &str) -> Result<(), Refusal> {
        let name = match step {
            CardStep::Hold => "hold",
            CardStep::Release => "release",
            CardStep::Capture => "capture",
            CardStep::Refund => "refund",
        };
        p.card_step(
            &MemoryIdentity::default(),
            &format!("card.partner.{name}:{id}"),
            step,
            "ada",
            "USDC",
            amt(amount),
            T,
        )
    }

    fn hold(p: &TestPartner, id: &str, amount: &str) -> Result<(), Refusal> {
        step(p, CardStep::Hold, id, amount)
    }

    fn code<X: std::fmt::Debug>(r: Result<X, Refusal>) -> &'static str {
        match r.unwrap_err() {
            Refusal::Bank(b) => b.row.code,
            other => panic!("{other:?}"),
        }
    }

    fn used(p: &TestPartner) -> Amount {
        p.lock().left_lately("ada", "USDC", Way::Away, T).unwrap()
    }

    #[test]
    fn the_smaller_of_the_two_limits_counts() {
        let count = Arc::new(Count::default());
        *count.wallet.lock().unwrap() = amt("700");
        let p = with(&count);
        assert_eq!(code(hold(&p, "a", "300.01")), OVER_THE_DAY);
        assert_eq!((used(&p), count.sum()), (Amount::ZERO, Amount::ZERO));
        hold(&p, "a", "300").unwrap();
        assert_eq!(p.smaller_room("ada", amt("700"), T).unwrap(), Amount::ZERO);
        // Asked beforehand, it says the same and counts nothing.
        assert_eq!(
            code(p.fits_the_shared_day("ada", amt("0.01"), T)),
            OVER_THE_DAY
        );
        assert_eq!(count.sum(), amt("300"));

        // A count that is wrong and knows no limit doesn't lift the bank's own.
        let wrong = Arc::new(Count::default());
        wrong.unlimited.store(true, Ordering::SeqCst);
        let p = with(&wrong);
        hold(&p, "a", "1000").unwrap();
        let asked = wrong.takes.load(Ordering::SeqCst);
        assert_eq!(code(hold(&p, "b", "0.01")), OVER_THE_DAY);
        assert_eq!(wrong.takes.load(Ordering::SeqCst), asked);
        assert_eq!(used(&p), amt("1000"));
        assert_eq!(p.smaller_room("ada", amt("5"), T).unwrap(), amt("5"));
    }

    #[test]
    fn no_answer_is_never_no_limit() {
        let count = Arc::new(Count::default());
        let p = with(&count);
        count.silent.store(true, Ordering::SeqCst);
        assert_eq!(code(hold(&p, "a", "1")), "bank.extra_controls_unavailable");
        assert!(p.smaller_room("ada", amt("1000"), T).is_err());
        assert!(p.fits_the_shared_day("ada", amt("1"), T).is_err());
        assert_eq!(used(&p), Amount::ZERO);
        count.silent.store(false, Ordering::SeqCst);
        hold(&p, "a", "1").unwrap();
        // Told again it is the same purchase: nobody is asked, and it counts once.
        count.silent.store(true, Ordering::SeqCst);
        hold(&p, "a", "1").unwrap();
        // What comes back to its owner waits for nobody.
        step(&p, CardStep::Release, "a", "1").unwrap();
        assert_eq!((used(&p), count.sum()), (Amount::ZERO, amt("1")));
    }

    #[test]
    fn the_next_quote_and_check_see_a_release_even_if_the_counter_was_away() {
        let count = Arc::new(Count::default());
        let p = with(&count);
        hold(&p, "a", "1000").unwrap();
        count.silent.store(true, Ordering::SeqCst);
        step(&p, CardStep::Release, "a", "400").unwrap();
        assert_eq!(used(&p), amt("600"));
        assert!(p.smaller_room("ada", amt("400"), T).is_err());
        count.silent.store(false, Ordering::SeqCst);
        *count.wallet.lock().unwrap() = amt("50");
        assert_eq!(p.smaller_room("ada", amt("400"), T).unwrap(), amt("350"));
        p.fits_the_shared_day("ada", amt("350"), T).unwrap();
        assert_eq!(
            code(p.fits_the_shared_day("ada", amt("350.01"), T)),
            OVER_THE_DAY
        );
        assert_eq!(count.sum(), amt("600"));
    }

    #[test]
    fn a_cancel_or_a_return_frees_the_transfer_for_the_next_check() {
        use crate::partner::{AccountRef, MoveRequest, door::Allowance, payouts_account};
        for paid in [false, true] {
            let count = Arc::new(Count::default());
            let p = with(&count);
            let main = || AccountRef::main("ada", "USDC");
            let pot = || AccountRef {
                space_id: Some("bank-pay:rent".to_owned()),
                ..main()
            };
            let go = |part: &str, from, to| {
                let req = MoveRequest {
                    key: format!("dated-bill:rent:{part}"),
                    from,
                    to,
                    amount: amt("1000"),
                    payees: None,
                };
                p.lock().move_out(&req, Allowance::Daily, T).unwrap();
            };
            go("reserve", main(), pot());
            assert_eq!(p.smaller_room("ada", amt("1000"), T).unwrap(), Amount::ZERO);
            if paid {
                go("pay", pot(), payouts_account("USDC"));
                go("return", payouts_account("USDC"), main());
            } else {
                go("cancel", pot(), main());
            }
            p.fits_the_shared_day("ada", amt("1"), T).unwrap();
            assert_eq!(p.smaller_room("ada", amt("1000"), T).unwrap(), amt("1000"));
            assert_eq!((used(&p), count.sum()), (Amount::ZERO, Amount::ZERO));
        }
    }

    #[test]
    fn a_release_and_refund_are_visible_to_the_wallet_before_the_next_quote() {
        let count = Arc::new(Count::default());
        let p = with(&count);
        hold(&p, "a", "600").unwrap();
        step(&p, CardStep::Capture, "a", "500").unwrap();
        for _ in 0..2 {
            step(&p, CardStep::Release, "a", "100").unwrap();
            step(&p, CardStep::Refund, "a", "150").unwrap();
            assert_eq!((used(&p), count.sum()), (amt("350"), amt("350")));
        }
    }

    #[test]
    fn a_final_no_from_the_issuer_frees_the_wallet_before_either_page_is_read() {
        let count = Arc::new(Count::default());
        let p = with(&count);
        let notice = |event: &str, kind: &str, step| {
            p.card_step(
                &MemoryIdentity::default(),
                &format!("card.partner.notice:one:{event}:{kind}"),
                step,
                "ada",
                "USDC",
                amt("1000"),
                T,
            )
            .unwrap();
        };
        notice("ask", "card_hold", CardStep::Hold);
        assert_eq!(count.room(), Amount::ZERO);
        for _ in 0..2 {
            notice("decline", "card_release", CardStep::Release);
            assert_eq!(count.room(), amt("1000"));
            let own = p.lock().day_left("ada", "USDC", T).unwrap().unwrap();
            assert_eq!(p.smaller_room("ada", own, T).unwrap(), count.room());
            assert_eq!(p.smaller_room("ada", amt("2000"), T).unwrap(), count.room());
        }
        hold(&p, "next", "100").unwrap();
        assert_eq!(count.room(), amt("900"));
    }

    #[test]
    fn a_completed_retry_keeps_the_same_count_across_restarts() {
        let count = Arc::new(Count::default());
        let mut p = with(&count);
        let failed: Result<(), _> = p.within_the_shared_day(
            "ada",
            T,
            |_| {
                Ok(vec![Went::new(
                    "card.partner.hold:a",
                    Way::Away,
                    amt("800"),
                    Amount::ZERO,
                )?])
            },
            |_| Err(partner_down()),
        );
        assert!(failed.is_err());
        hold(&p, "a", "800").unwrap();
        assert_eq!(count.sum(), amt("800"));
        count.silent.store(true, Ordering::SeqCst);
        step(&p, CardStep::Release, "a", "800").unwrap();
        count.silent.store(false, Ordering::SeqCst);
        for _ in 0..3 {
            p = p.with_day(Box::new(Arc::clone(&count)));
            assert_eq!(p.smaller_room("ada", amt("1000"), T).unwrap(), amt("1000"));
            assert_eq!(count.sum(), Amount::ZERO);
            assert_eq!(count.rows.lock().unwrap().len(), 2);
        }
        hold(&p, "b", "1000").unwrap();
        assert_eq!((used(&p), count.sum()), (amt("1000"), amt("1000")));
    }

    #[test]
    fn what_came_back_makes_room_there_too_also_after_a_restart() {
        let count = Arc::new(Count::default());
        let p = with(&count);
        hold(&p, "a", "900").unwrap();
        step(&p, CardStep::Release, "a", "850.5").unwrap();
        hold(&p, "b", "950.5").unwrap();
        assert_eq!((used(&p), count.sum()), (amt("1000"), amt("1000")));

        // The book stays, and what was told is forgotten: told again, it counts once.
        let p = TestPartner {
            day: Some(Day::new(Box::new(Arc::clone(&count)))),
            ..p
        };
        step(&p, CardStep::Release, "b", "950.5").unwrap();
        hold(&p, "c", "100").unwrap();
        assert_eq!((used(&p), count.sum()), (amt("149.5"), amt("149.5")));
    }

    #[test]
    fn what_left_before_anybody_asked_is_counted_and_never_judged() {
        let count = Arc::new(Count::default());
        *count.wallet.lock().unwrap() = amt("500");
        let p = with(&count);
        let alone = TestPartner { day: None, ..p };
        hold(&alone, "a", "600").unwrap();
        let p = alone.with_day(Box::new(Arc::clone(&count)));
        assert_eq!(code(hold(&p, "b", "1")), OVER_THE_DAY);
        assert_eq!((used(&p), count.sum()), (amt("600"), amt("600")));
    }

    #[test]
    fn a_move_that_was_never_made_gives_its_day_back_and_can_be_tried_again() {
        let count = Arc::new(Count::default());
        let p = with(&count);
        let asks = |_: &mut State| -> Result<Vec<Went>, Refusal> {
            Ok(vec![
                Went::new("card.partner.hold:a", Way::Away, amt("400"), Amount::ZERO)?,
                Went::new("card.partner.hold:a:fee", Way::Away, amt("1"), Amount::ZERO)?,
            ])
        };
        for _ in 0..3 {
            let failed: Result<(), _> =
                p.within_the_shared_day("ada", T, asks, |_| Err(partner_down()));
            assert!(failed.is_err());
            assert_eq!(count.sum(), Amount::ZERO);
        }
        // One of two parts has no room: neither is counted.
        *count.wallet.lock().unwrap() = amt("599.5");
        let made = p.within_the_shared_day("ada", T, asks, |_| Ok(()));
        assert_eq!(code(made), OVER_THE_DAY);
        assert_eq!(count.sum(), Amount::ZERO);
        *count.wallet.lock().unwrap() = Amount::ZERO;
        hold(&p, "a", "400").unwrap();
        assert_eq!((used(&p), count.sum()), (amt("400"), amt("400")));
    }

    #[test]
    fn the_worker_repeats_a_return_without_waiting_for_a_quote() {
        let count = Arc::new(Count::default());
        let p = with(&count);
        hold(&p, "a", "1000").unwrap();
        count.silent.store(true, Ordering::SeqCst);
        step(&p, CardStep::Release, "a", "400").unwrap();
        assert_eq!(count.room(), Amount::ZERO);
        count.silent.store(false, Ordering::SeqCst);
        for _ in 0..2 {
            p.retry_shared_day(T).unwrap();
            assert_eq!(count.room(), amt("400"));
        }
    }

    #[test]
    fn an_unknown_write_waits_for_the_book_then_releases_only_what_never_left() {
        let count = Arc::new(Count::default());
        let p = with(&count);
        let failed: Result<(), _> = p.within_the_shared_day(
            "ada",
            T,
            |_| {
                Ok(vec![Went::new(
                    "card.partner.hold:a",
                    Way::Away,
                    amt("1000"),
                    Amount::ZERO,
                )?])
            },
            |state| {
                state.book.behind = true;
                state.asked_at = Some(std::time::Instant::now());
                Err(partner_down())
            },
        );
        assert!(failed.is_err());
        assert_eq!(count.room(), Amount::ZERO);
        p.lock().asked_at = None;
        p.retry_shared_day(T).unwrap();
        assert_eq!(count.room(), amt("1000"));
        hold(&p, "a", "1000").unwrap();
        p.retry_shared_day(T).unwrap();
        assert_eq!(count.room(), Amount::ZERO);
    }

    #[test]
    fn a_rounding_never_makes_room() {
        let went = |amount: &str, back: &str| {
            let one = Went::new("k", Way::Away, amt(amount), amt(back)).unwrap();
            (one.amount, one.back)
        };
        assert_eq!(went("1.0000001", "0"), (amt("1.000001"), Amount::ZERO));
        assert_eq!(
            went("1.0000001", "0.5000009"),
            (amt("1.000001"), amt("0.5"))
        );
        assert_eq!(
            went("1.0000001", "1.0000001"),
            (amt("1.000001"), amt("1.000001"))
        );
    }

    struct Wire {
        answer: Result<(u16, &'static str), ()>,
        seen: Arc<Mutex<Vec<(String, String)>>>,
    }
    impl Fetch for Wire {
        fn fetch(&self, req: &HttpRequest) -> Result<HttpResponse, FetchError> {
            assert_eq!(req.timeout_ms, Some(ASK_MS));
            self.seen
                .lock()
                .unwrap()
                .push((req.url.clone(), req.body.clone().unwrap_or_default()));
            self.answer
                .map(|(status, body)| HttpResponse {
                    status,
                    body: body.to_owned(),
                })
                .map_err(|()| FetchError {
                    message: "cut".to_owned(),
                })
        }
    }

    #[test]
    fn only_a_clear_answer_is_one() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let asked = |answer| {
            MoneyHttp::new(
                "http://money/",
                CallSigner::new(
                    "svc-bank",
                    "svc-money",
                    "TEST-secret-of-at-least-32-characters",
                    None,
                ),
                Box::new(Wire {
                    answer,
                    seen: Arc::clone(&seen),
                }),
            )
        };
        let take = |answer| {
            asked(answer).take(&Take {
                user: "u",
                name: "k",
                amount: amt("4.5"),
                bill: false,
                happened: false,
                lookup: false,
            })
        };
        let yes = r#"{"ok":true,"limited":true,"left":"995.5","again":null}"#;
        assert_eq!(take(Ok((200, yes))), Ok(Answer::Yes));
        assert_eq!(
            seen.lock().unwrap().first().unwrap(),
            &(
                "http://money/s2s/v1/day/take".to_owned(),
                r#"{"userId":"u","key":"k","asset":"USDC","amount":"4.5","counts":"day","happened":false}"#.to_owned()
            )
        );
        let no = r#"{"ok":false,"limited":true,"left":"2","again":null}"#;
        assert_eq!(
            take(Ok((200, no))),
            Ok(Answer::No {
                left: Some(amt("2"))
            })
        );
        let over = r#"{"code":"money.over"}"#;
        assert_eq!(take(Ok((409, over))), Ok(Answer::Over));
        for answer in [
            Err(()),
            Ok((500, yes)),
            Ok((200, "")),
            Ok((200, "{}")),
            Ok((200, over)),
            Ok((409, r#"{"code":"money.key_used"}"#)),
            Ok((503, r#"{"code":"money.unseen"}"#)),
        ] {
            assert_eq!(take(answer), Err(Silent), "{answer:?}");
        }
        let read = |answer| asked(answer).left("u");
        let day = r#"{"day":{"limited":true,"left":"7","frees":[]},"bill":{"limited":false,"left":null,"frees":[]}}"#;
        assert_eq!(
            read(Ok((200, day))),
            Ok(Some(DayRoom {
                left: amt("7"),
                frees: vec![]
            }))
        );
        let none = r#"{"day":{"limited":false,"left":null,"frees":[]}}"#;
        assert_eq!(read(Ok((200, none))), Ok(None));
        // Limited, and nobody says how much is left: that is no answer.
        let odd = r#"{"day":{"limited":true,"left":null}}"#;
        assert_eq!(read(Ok((200, odd))), Err(Silent));
        assert_eq!(read(Err(())), Err(Silent));
    }
    #[test]
    fn a_late_answer_cannot_reopen_a_returned_attempt_or_shrink_a_return() {
        let day = Day::new(Box::new(Arc::new(Count::default())));
        let old = Told {
            tries: 0,
            attempt: 1,
            counted: true,
            back: Amount::ZERO,
            at: T,
        };
        let undone = Told {
            tries: 1,
            attempt: 0,
            counted: false,
            ..old
        };
        day.keep("send", undone);
        day.keep("send", old);
        let kept = day.told("send").unwrap();
        assert_eq!(kept.tries, 1);
        assert!(!kept.counted);
        let new = Told {
            tries: 1,
            attempt: 2,
            counted: true,
            ..old
        };
        day.keep("send", new);
        day.keep(
            "send",
            Told {
                back: amt("400"),
                ..new
            },
        );
        day.keep("send", new);
        assert_eq!(day.told("send").unwrap().back, amt("400"));
    }
    #[test]
    fn a_waiting_charge_rechecks_the_book_without_holding_it() {
        use std::sync::mpsc;
        let count = Arc::new(Count::default());
        let p = with(&count);
        let day = p.day.as_ref().unwrap();
        let claim = day.claim(vec!["same".to_owned()]).unwrap();
        let (entered, ready) = mpsc::channel();
        let reads = AtomicUsize::new(0);
        std::thread::scope(|scope| {
            let waiting = scope.spawn(|| {
                p.within_the_shared_day(
                    "ada",
                    T,
                    |_| {
                        if reads.fetch_add(1, Ordering::SeqCst) == 0 {
                            entered.send(()).unwrap();
                            return Ok(vec![Went::new(
                                "same",
                                Way::Away,
                                amt("800"),
                                Amount::ZERO,
                            )?]);
                        }
                        Ok(Vec::new())
                    },
                    |_| Ok(()),
                )
            });
            ready
                .recv_timeout(std::time::Duration::from_secs(5))
                .unwrap();
            // Acquiring the book proves the other planner released it before waiting.
            drop(p.lock());
            drop(claim);
            waiting.join().unwrap().unwrap();
        });
        assert_eq!(reads.load(Ordering::SeqCst), 2);
        assert_eq!(count.takes.load(Ordering::SeqCst), 0);
    }
}
