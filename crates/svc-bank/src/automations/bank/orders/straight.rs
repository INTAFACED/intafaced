//! A shop paid with dollars that go straight from the guest's own wallet to the partner, at an address that it gave for this one payment. No contract of ours
//! keeps them and nobody here can call them back, so every end is the partner's own word about the payment and the network's about the dollars.
//!
//! `waiting`: offered, and nothing has left or it is on its way. `submitting`: the dollars are at that address, and nobody knows yet. `arrived`: the partner has
//! proven that the shop has its rupiah. `returning`: the shop has nothing, and the dollars are on their way back until `back_by`. `returned`: the network shows
//! them in the wallet again. `kept`: the shop has nothing, and its rupiah lie with the partner in the guest's name. `review`: what the partner says can't be.
//! `cancelled`: they never left, and the partner has closed the address.
//!
//! From `submitting` on nothing here stops it: the partner acts on the dollars and not on our word. Silence changes no stage.
use super::wallet::{Next, inner, named};
use super::{
    Bank, DAY, Deps, Json, Order, Refusal, field, invalid, pg, rests_for, unavailable, with,
};
use crate::automations::bank::{rail, spends::Said};
use service_kit::time::Instant;

/// A payment that was paid can still be taken back by the shop's side. For so long the partner is asked about that.
pub(super) const TAKES_BACK_MS: i64 = 90 * DAY;
/// How often the partner is asked whether dollars that are on their way back have left it. With the next one it stays under the minute after which the day's
/// comparison rings (`SETTLES_MS` in `days.rs`).
const ASKS_MS: i64 = 40_000;
/// Once it says that they have, the network shows them within seconds. For the first minutes it is looked at that often.
const SEES_MS: i64 = 5_000;
const SOON_MS: i64 = 120_000;
/// So long after the day that the partner named somebody here hears that they aren't back.
const LATE_MS: i64 = 3_600_000;
/// An address that the partner won't close for so long: somebody here hears it.
const CLOSES_MS: i64 = 600_000;

/// Where the guest's dollars go: what the partner said when it set the payment aside. Whether the signature is its own, svc-personal-pay and the page that
/// signs each look at for themselves.
pub(super) struct Place {
    to: String,
    /// Milliseconds. A whole second.
    pub until: i64,
    signature: String,
}
impl Place {
    /// It has to be for the wallet that pays, and for exactly the cents that the guest has read.
    pub fn read(pays: &Json, from: &str, debit: i64) -> Result<Self, Refusal> {
        let is = |name: &str, what: &str| field(pays, name).is_ok_and(|says| says == what);
        let units = (i128::from(debit) * 10_000).to_string();
        let until = rail::whole(pays, "untilMs")?;
        if !is("unit", "USDC")
            || !is("units", &units)
            || !field(pays, "from")?.eq_ignore_ascii_case(from)
            || pays.get("places").and_then(Json::as_whole) != Some(6)
            || until % 1_000 != 0
        {
            return Err(unavailable());
        }
        Ok(Self {
            to: field(pays, "to")?.to_owned(),
            until,
            signature: field(pays, "signature")?.to_owned(),
        })
    }
    /// The same for svc-personal-pay.
    pub fn offers(self, from: &str) -> [(&'static str, Json); 3] {
        [
            ("partner", Json::str(self.to)),
            ("payer", Json::str(from)),
            (
                "straight",
                Json::obj([
                    ("until", Json::int(self.until / 1_000)),
                    ("signature", Json::str(self.signature)),
                ]),
            ),
        ]
    }
}
/// When the partner says that this happened.
pub(super) fn when(answer: &Json, state: &str) -> Option<i64> {
    let Some(Json::Array(events)) = answer.get("events") else {
        return None;
    };
    events
        .iter()
        .find(|e| field(e, "state").ok() == Some(state))
        .and_then(|e| e.get("at"))
        .and_then(Json::as_whole)
        .filter(|at| *at > 0)
}
/// Nobody is told "paid" on a word alone.
fn is_proven(answer: &Json) -> bool {
    answer
        .get("proof")
        .and_then(|proof| field(proof, "receipt").ok())
        .is_some_and(|receipt| !receipt.is_empty())
}

impl Order {
    pub(super) fn straight_is_over(&self, now: i64, watched: bool) -> bool {
        match self.stage.as_str() {
            "arrived" => watched || now > self.arrived.unwrap_or(now).saturating_add(TAKES_BACK_MS),
            // Nobody waits for that at a till.
            "returning" => watched,
            _ => !self.open(),
        }
    }
    pub(super) fn straight_step(
        &mut self,
        bank: &Bank,
        d: &Deps<'_>,
        waits: bool,
    ) -> Result<Next, Refusal> {
        let (offered, state) = match self.seen(d, None)? {
            Some((_, state)) if waits && state == "sending" => {
                self.seen(d, Some("sending"))?.ok_or_else(unavailable)?
            }
            Some(seen) => seen,
            None => return self.offer(bank, d),
        };
        match (self.stage.as_str(), state.as_str()) {
            ("waiting", "to_sign") if self.too_late(d.now().0) => self.off(d),
            (_, "unclear" | "to_sign" | "sending") => Ok(Next::Later),
            ("waiting", "missed") => self.closes(bank, d),
            (_, "returned") => self.is_back(d),
            ("waiting", "held") => {
                self.save(d, "submitting")?;
                Ok(Next::Again)
            }
            (_, "held" | "paid") => self.hears(bank, d, &offered),
            _ => Err(unavailable()),
        }
    }
    /// Nothing left the wallet, and our wallets let nothing go for it any more. But the address still stands at the partner, and dollars that somebody sends
    /// there by hand would pay the shop. So it is over only once the partner has closed it: what comes then goes back.
    fn closes(&mut self, bank: &Bank, d: &Deps<'_>) -> Result<Next, Refusal> {
        let (answer, _) = self.look_up(d, bank)?;
        let said = match field(&answer, "state")? {
            "missing" => bank.ask(Json::obj([
                ("op", Json::str("cancel")),
                ("ref", Json::str(&self.id)),
                ("bookId", Json::str(field(&answer, "bookId")?)),
            ])),
            _ => Ok(answer),
        };
        let is_closed = said.is_ok_and(|said| {
            field(&said, "ref").ok() == Some(&*self.id)
                && field(&said, "state").ok() == Some("cancelled")
        });
        if !is_closed {
            let is_long = d.now().0 > self.due.saturating_add(CLOSES_MS);
            let says = is_long.then(|| {
                format!(
                    "Payment {}: nothing left the guest’s wallet through us, and the partner doesn’t close its address. Dollars may have come there another way.",
                    self.id
                )
            });
            self.unclear(d, says.as_deref())?;
            return Ok(Next::Later);
        }
        self.unclear(d, None)?;
        self.give_back(bank);
        self.save(d, "cancelled")?;
        Ok(Next::Again)
    }
    fn is_back(&mut self, d: &Deps<'_>) -> Result<Next, Refusal> {
        self.unclear(d, None)?;
        self.save(d, "returned")?;
        Ok(Next::Again)
    }
    /// The dollars are at the partner's address. What it says now, and who has to hear it.
    fn hears(&mut self, bank: &Bank, d: &Deps<'_>, offered: &Json) -> Result<Next, Refusal> {
        let (mut answer, head) = self.look_up(d, bank)?;
        if field(&answer, "ref")? != self.id {
            return Err(invalid());
        }
        if field(&answer, "state")? == "missing" {
            if self.stage != "submitting" {
                return self.stays(d);
            }
            let landed = inner(inner(offered, "spend")?, "transaction")?;
            let landed = Json::str(field(landed, "hash")?);
            answer = self.hand_over(d, bank, &answer, head, Some(&landed))?;
        }
        let state = field(&answer, "state")?.to_owned();
        let is_it = state != "review" && self.is_this(&answer, &state)?;
        // What was paid can only be taken back.
        let was_paid = self.arrived.is_some();
        match state.as_str() {
            "accepted" | "on_way" if is_it && !was_paid => self.stays(d),
            "arrived" if is_it && is_proven(&answer) => {
                self.note_times(&answer);
                self.tells(d, vec![("told", Json::str("paid"))])?;
                self.unclear(d, None)?;
                let now = d.now().0;
                let pause = rests_for(self.arrived, now);
                self.save_at(d, "arrived", now.saturating_add(pause))?;
                Ok(Next::Rests)
            }
            // Said, and without its proof. That is no answer yet.
            "arrived" if is_it && !was_paid => self.stays(d),
            "returning" if is_it && !was_paid => {
                let by = rail::whole(&answer, "backByMs").ok();
                let mut told = vec![("told", Json::str("returning"))];
                if let Some(by) = by {
                    told.push(("backBy", Json::str(Instant(by).iso())));
                }
                self.tells(d, told)?;
                self.back_by = by.or(self.back_by);
                self.note_ends(d, &answer)?;
                self.goes_back(d, None)
            }
            "returned" if is_it => {
                // It was paid first, and that stands in the receipt beside its return.
                self.note_times(&answer);
                self.note_ends(d, &answer)?;
                let came = field(&answer, "came")?;
                let told = vec![
                    ("told", Json::str("returned")),
                    ("transaction", Json::str(came)),
                ];
                let said = self.tells(d, told)?;
                // The partner says that it has sent them. That they are there, only the network says.
                if field(inner(&said, "spend")?, "state")? == "returned" {
                    return self.is_back(d);
                }
                self.goes_back(d, when(&answer, "returned"))
            }
            "kept" if is_it && !was_paid => {
                self.tells(d, vec![("told", Json::str("kept"))])?;
                self.note_ends(d, &answer)?;
                self.unclear(d, None)?;
                self.save(d, "kept")?;
                Ok(Next::Again)
            }
            _ => {
                self.unclear(
                    d,
                    Some(&format!(
                        "Payment {}: the guest’s dollars are at the partner’s address, and the partner doesn’t say where they or the rupiah are.",
                        self.id
                    )),
                )?;
                if self.stage == "submitting" {
                    self.save(d, "review")?;
                }
                self.stays(d)
            }
        }
    }
    /// Nothing new. What is paid or on its way back is asked about less often than what somebody at a till waits for.
    fn stays(&mut self, d: &Deps<'_>) -> Result<Next, Refusal> {
        let now = d.now().0;
        let (stage, pause) = match self.stage.as_str() {
            "arrived" => ("arrived", rests_for(self.arrived, now)),
            "returning" => ("returning", ASKS_MS),
            _ => return Ok(Next::Later),
        };
        self.save_at(d, stage, now.saturating_add(pause))?;
        Ok(Next::Rests)
    }
    /// `left`: when the partner sent them, once it says so.
    fn goes_back(&mut self, d: &Deps<'_>, left: Option<i64>) -> Result<Next, Refusal> {
        let now = d.now().0;
        let is_near = left.is_some_and(|at| now < at.saturating_add(SOON_MS));
        let pause = if is_near { SEES_MS } else { ASKS_MS };
        let is_late = self
            .back_by
            .is_some_and(|by| now > by.saturating_add(LATE_MS));
        let says = is_late.then(|| {
            format!(
                "Payment {}: the partner said that the guest’s dollars would be back by now, and the network doesn’t show them in the wallet.",
                self.id
            )
        });
        self.unclear(d, says.as_deref())?;
        self.save_at(d, "returning", now.saturating_add(pause))?;
        Ok(Next::Rests)
    }
    fn unclear(&self, d: &Deps<'_>, says: Option<&str>) -> Result<(), Refusal> {
        rail::alarm(d, "guest_dollars", &self.plan, says)
    }
    /// Written down before the stage, so that a crash in between forgets neither.
    fn note_ends(&self, d: &Deps<'_>, answer: &Json) -> Result<(), Refusal> {
        let now = d.now().0;
        let taken = when(answer, "returning").or_else(|| when(answer, "kept"));
        let taken = if self.arrived.is_none() {
            taken.or(Some(now))
        } else {
            None
        };
        let came = when(answer, "returned");
        with(d.store(), |c| {
            c.execute(
                "UPDATE bank.shop_payments SET back_by_ms=COALESCE($2,back_by_ms),taken_ms=COALESCE(taken_ms,$3),came_ms=COALESCE(came_ms,$4) WHERE plan=$1::text::uuid",
                &[&self.plan, &self.back_by, &taken, &came],
            )
            .map(|_| ())
            .map_err(|e| pg(&e))
        })
    }
    /// svc-personal-pay hears it first, so that no page reads an end here that the payment itself doesn't have. Said again, it is the same.
    fn tells(&self, d: &Deps<'_>, what: Vec<(&'static str, Json)>) -> Result<Json, Refusal> {
        let spends = d.w.spends.as_ref().ok_or_else(unavailable)?;
        let mut word = vec![("id", Json::str(&self.id))];
        word.extend(what);
        match spends.ask("/told", named(word).compact()) {
            Said::Yes(said) => Ok(said),
            _ => Err(unavailable()),
        }
    }
}
