//! A shop or a bill (`bill.rs`) paid straight from somebody's own wallet. The dollars wait in our contract, the partner is asked only while they do, and its signed word sends them
//! to it or back. Once it arrived the partner is still asked whether it was taken back, and then what is left of it goes to the wallet again. What svc-personal-pay says of them is the truth about the dollars, and what the partner says is the truth about the payment. Nothing
//! here holds or moves money, and every step can be taken again. A partner that takes the guest's dollars directly has its steps in `straight.rs`.
//!
//! `waiting`: offered, and nothing has left or it is on its way. `submitting`: the dollars wait, the partner is asked. `on_way`: whoever is paid has the money and
//! the partner's word is on its way to the network. `arrived`: the partner has its dollars too. `cancelling`: it isn't paid and the dollars come back.
//! `returned`: they are back. `cancelled`: they never left.
use super::straight::{TAKES_BACK_MS, when};
use super::{
    Bank, Deps, Json, Order, RETRY_MS, Refusal, SHOP_MS, SHOP_RETRY_MS, Verdict, field, invalid,
    load, may_pay, pg, rests_for, unavailable, with,
};
use crate::automations::bank::{guests, positive, rail, shop, spends::Said, text};
use crate::{door::Ctx, spaces::space::in_tx};
use service_kit::time::Instant;
use sha2::{Digest, Sha256};
use std::time::{Duration, Instant as Clock};

/// Whoever stands at the till and has just signed waits this long for an answer. Then the app asks again.
const WATCHES: Duration = Duration::from_secs(9);
/// What they don't sign in this time never goes.
const SIGNS_S: u32 = 90;
/// So many numbers are looked at in one go. The next round goes on where this one ended.
const AT_ONCE: u32 = 20;
/// What isn't over. What has arrived comes after all of it.
const GOING: &str = "o.stage NOT IN ('arrived','cancelled','returned','stopped','kept')";
/// So many of them a round goes on with.
const ROUND: i64 = 32;
/// A bank can send a bill back after it had arrived. For so long it is asked about that, once an hour. About a shop it is asked for `TAKES_BACK_MS`.
const BOUNCES_MS: i64 = 30 * super::DAY;
const HOUR_MS: i64 = 3_600_000;
/// How soon it is looked again whether dollars that went back are there for good.
const SETTLES_MS: i64 = 60_000;

pub(super) enum Next {
    /// Something has changed: look again at once.
    Again,
    /// It waits for the person, the partner or the network.
    Later,
    /// Nobody at a till waits for it any more, and it has written down itself when it is asked about again.
    Rests,
}

pub(in super::super) fn dollars(cents: i64) -> String {
    format!("{}.{:02}", cents / 100, cents % 100)
}
pub(super) fn inner<'a>(said: &'a Json, name: &str) -> Result<&'a Json, Refusal> {
    said.get(name).ok_or_else(unavailable)
}
pub(super) fn named(fields: Vec<(&str, Json)>) -> Json {
    Json::Object(fields.into_iter().map(|(k, v)| (k.to_owned(), v)).collect())
}
/// What the partner has to know to give its word on it.
fn payment_of(offered: &Json) -> Result<Json, Refusal> {
    Ok(Json::obj([
        ("id", Json::str(field(offered, "payment")?)),
        ("contract", Json::str(field(offered, "contract")?)),
        ("chain", inner(offered, "chainId")?.clone()),
        ("before", Json::str(field(offered, "askBefore")?)),
    ]))
}
/// Another number that always follows from this one, for a refund whose time ran out at the network.
fn another(number: &str, n: u32) -> String {
    if n == 0 {
        return number.to_owned();
    }
    let hash = format!("{:x}", Sha256::digest(format!("{number}/{n}")));
    let part = |from: usize, to: usize| hash.get(from..to).unwrap_or_default();
    format!(
        "{}-{}-4{}-8{}-{}",
        part(0, 8),
        part(8, 12),
        part(13, 16),
        part(17, 20),
        part(20, 32)
    )
}

/// The yes of somebody at a till or with a bill. Nothing leaves by it: their wallet signs next. The same call again, also after that, says how it stands and goes on with it.
pub(in super::super) fn take(
    bank: &Bank,
    d: &Deps<'_>,
    user: &str,
    ctx: &Ctx<'_>,
) -> Result<Json, Refusal> {
    let v = |k| text(&ctx.input, k);
    let id = v("id").to_ascii_lowercase();
    let (minor, debit) = (positive(v("minor"))?, positive(v("debit"))?);
    let same = |c: &mut postgres::Client| {
        c.query_opt(
            "SELECT p.user_id=$2 AND p.payee=$3::text::uuid AND p.minor=$4 AND p.debit=$5 AND COALESCE(s.code,'')=$6 AND o.wallet
                AND COALESCE((SELECT i.reference FROM bank.received_invoices i WHERE i.plan=p.id),'')=$7
             FROM bank.bank_plans p JOIN bank.bank_orders o ON o.plan=p.id LEFT JOIN bank.shop_payments s ON s.plan=p.id WHERE p.id=$1::text::uuid",
            &[&id, &user, &v("payee"), &minor, &debit, &v("shopCode"), &v("reference")],
        )
        .map(|row| row.map(|r| r.get::<_, Option<bool>>(0) == Some(true)))
        .map_err(|e| pg(&e))
    };
    match with(d.store(), same)? {
        Some(true) => {}
        Some(false) => return Err(invalid()),
        None if v("shopCode").is_empty() => {
            super::bill::write_down(bank, d, user, ctx, (&id, minor, debit))?;
        }
        None => write_down(bank, d, user, ctx, (&id, minor, debit))?,
    }
    let order = load(d, user, &id, 0)?;
    advance(bank, d, &order, true)
}
fn write_down(
    bank: &Bank,
    d: &Deps<'_>,
    user: &str,
    ctx: &Ctx<'_>,
    (id, minor, debit): (&str, i64, i64),
) -> Result<(), Refusal> {
    let v = |k| text(&ctx.input, k);
    if d.w.spends.is_none() {
        return Err(unavailable());
    }
    let price = bank.price(d, user, v("payee"), v("minor"), Some(id), "")?;
    if field(&price, "debit")? != v("debit") || field(&price, "currency")? != v("currency") {
        return Err(invalid());
    }
    let preview = inner(&price, "preview")?;
    let ours: i64 = field(preview, "ours")?.parse().map_err(|_| invalid())?;
    let is_straight = preview.get("straight") == Some(&Json::Bool(true));
    let from = v("payer").to_ascii_lowercase();
    let known = if is_straight {
        // The address is for one wallet, so the partner has to hear which. And nothing of it is ours to give for a first bill.
        if from.is_empty() || !v("back").is_empty() {
            return Err(invalid());
        }
        Some(rail::known_as(d, user)?.ok_or_else(invalid)?)
    } else {
        None
    };
    let at_shop = bank.at_shop(d, user, ctx, &price)?.ok_or_else(invalid)?;
    crate::partner::door::fits_a_day(
        "USDC",
        service_kit::money::Amount::from_scaled(i128::from(debit) * super::CENT),
    )?;
    let now = d.now().0;
    let code = v("shopCode");
    let name: String = with(d.store(), |c| {
        c.query_one(
            "SELECT name FROM bank.test_payees WHERE id=$1::text::uuid AND user_id=$2",
            &[&v("payee"), &user],
        )
        .map(|r| r.get(0))
        .map_err(|e| pg(&e))
    })?;
    let agreed = Json::obj([
        ("shop", Json::str(&name)),
        ("code", Json::str(code)),
        ("currency", Json::str(v("currency"))),
        ("minor", Json::str(minor.to_string())),
        ("perDollar", Json::str(field(preview, "perDollar")?)),
        ("debit", Json::str(debit.to_string())),
        ("ours", Json::str(ours.to_string())),
    ]);
    bank.fair_rate(d, field(preview, "perDollar")?, (debit - ours, minor))?;
    let guest = known.as_deref().map(|number| rail::Guest {
        number,
        wallet: &from,
    });
    let aside = bank.set_aside(d, id, code, v("minor"), guest.as_ref())?;
    let doubt = aside.doubt;
    let offer = || -> Result<String, Refusal> {
        let mut offer = vec![
            ("id", Json::str(id)),
            ("userId", Json::str(user)),
            ("way", Json::str("shop")),
            ("payee", Json::str(&name)),
            ("title", Json::str(rail::rupiah(minor))),
            ("amount", Json::str(dollars(debit))),
            ("ours", Json::str(dollars(ours))),
            ("agreed", Json::str(agreed.compact())),
            ("signWithin", Json::int(SIGNS_S.into())),
        ];
        let mut last = now + SHOP_MS;
        match &aside.pays {
            Some(pays) => {
                let place = super::straight::Place::read(pays, &from, debit)?;
                last = last.min(place.until);
                offer.extend(place.offers(&from));
            }
            None => offer.push(("partner", Json::str(field(preview, "wallet")?))),
        }
        offer.push(("signBefore", Json::str(Instant(last).iso())));
        Ok(named(offer).compact())
    };
    let offer = offer().inspect_err(|_| bank.give_back(id))?;
    let written = in_tx(d.store(), |tx| {
        tx.execute(
            "INSERT INTO bank.bank_plans(id,user_id,payee,minor,debit,cadence,times,first_ms,source) VALUES($1::text::uuid,$2,$3::text::uuid,$4,$5,'once',1,0,'new')",
            &[&id, &user, &v("payee"), &minor, &debit],
        )
        .map_err(|e| pg(&e))?;
        shop::record(
            tx,
            id,
            user,
            (code, at_shop.once),
            (ours, doubt, is_straight),
        )?;
        tx.execute(
            "UPDATE bank.shop_payments SET offer=$2 WHERE plan=$1::text::uuid",
            &[&id, &offer],
        )
        .map_err(|e| pg(&e))?;
        if !v("back").is_empty() {
            guests::claim(tx, (id, user), (code, minor, debit - ours), v("back"), now)?;
        }
        tx.execute(
            "INSERT INTO bank.bank_orders(id,plan,occurrence,due_ms,retry_ms,wallet) VALUES($1::text::uuid,$1::text::uuid,0,$2,$3,true)",
            &[&id, &now, &now.saturating_add(RETRY_MS)],
        )
        .map(|_| ())
        .map_err(|e| pg(&e))
    });
    if written.is_err() {
        bank.give_back(id);
    }
    written
}

/// Their wallet said no: nothing of it can leave any more. False: no such payment from a wallet.
pub(super) fn call_off(
    bank: Option<&Bank>,
    d: &Deps<'_>,
    user: &str,
    plan: &str,
) -> Result<bool, Refusal> {
    let is_one = with(d.store(), |c| {
        c.query_opt(
            "SELECT 1 FROM bank.bank_orders o JOIN bank.bank_plans p ON p.id=o.plan WHERE o.wallet AND p.id=$1::text::uuid AND p.user_id=$2",
            &[&plan, &user],
        )
        .map_err(|e| pg(&e))
    })?;
    if is_one.is_none() {
        return Ok(false);
    }
    let bank = bank.ok_or_else(unavailable)?;
    let now = || load(d, user, plan, 0);
    let mut order = now()?;
    // One that was never offered is offered first and then called off. So a late offer can't bring it back.
    if order.stage == "waiting" && order.seen(d, None)?.is_none() {
        advance(bank, d, &order, false)?;
        order = now()?;
    }
    if order.stage == "waiting" {
        order.off(d)?;
        advance(bank, d, &order, false)?;
    }
    if now()?.stage == "cancelled" {
        return Ok(true);
    }
    Err(super::already_there())
}

/// Takes a payment as far as it can go now. `watched`: whoever pays is looking, so it waits a moment for the network.
pub(super) fn advance(
    bank: &Bank,
    d: &Deps<'_>,
    of: &Order,
    watched: bool,
) -> Result<Json, Refusal> {
    let end = Clock::now() + WATCHES;
    loop {
        let mut order = load(d, &of.user, &of.plan, of.n)?;
        if order.is_over(d.now().0, watched) {
            return order.view(d);
        }
        // The timer keeps its hands off it for as long as somebody here is at it.
        order.rests(d, RETRY_MS)?;
        let waits = watched && Clock::now() < end;
        match order.step(bank, d, waits) {
            Ok(Next::Again) => {}
            Ok(Next::Later) if waits && order.stage != "waiting" => {
                std::thread::sleep(Duration::from_millis(200));
            }
            Ok(Next::Rests) => return load(d, &of.user, &of.plan, of.n)?.view(d),
            // An answer that got lost: the next round asks again.
            Ok(Next::Later) | Err(Refusal::Bank(_) | Refusal::Trpc(_)) => {
                // Somebody stands at the till and waits for it.
                if order.code.is_some() && !matches!(order.stage.as_str(), "arrived" | "returning")
                {
                    order.rests(d, SHOP_RETRY_MS)?;
                }
                return load(d, &of.user, &of.plan, of.n)?.view(d);
            }
            Err(ours) => return Err(ours),
        }
    }
}
/// Everything that is still under way, whoever left.
pub(super) fn run(bank: &Bank, d: &Deps<'_>) -> Result<(), Refusal> {
    let rows = with(d.store(), |c| {
        let mut due = |which: &str, room: i64| {
            c.query(
                &format!(
                    "{} WHERE o.wallet AND {which} AND o.retry_ms<=$1 ORDER BY o.retry_ms,o.id LIMIT $2",
                    super::select()
                ),
                &[&d.now().0, &room],
            )
            .map_err(|e| pg(&e))
        };
        // First what somebody waits for. However much that is, some of those that arrived are asked about too: one of them may have come back.
        let mut rows = due(GOING, ROUND)?;
        let room = ROUND
            .saturating_sub(i64::try_from(rows.len()).unwrap_or(ROUND))
            .max(super::ARRIVED_AT_LEAST);
        rows.extend(due("o.stage='arrived'", room)?);
        Ok(rows)
    })?;
    // One that can't go on holds up no other.
    let mut all = Ok(());
    for row in rows {
        let order = Order::row(&row);
        // Nothing comes after this one. Left here it would be first in line for ever, and enough of them would stop every other payment.
        let goes = if order.is_over(d.now().0, false) {
            order.rests(d, i64::MAX)
        } else {
            advance(bank, d, &order, false).map(|_| ())
        };
        all = all.and(goes);
    }
    all
}

impl Order {
    fn rests(&self, d: &Deps<'_>, pause: i64) -> Result<(), Refusal> {
        with(d.store(), |c| {
            c.execute(
                "UPDATE bank.bank_orders SET retry_ms=$2 WHERE id=$1::text::uuid",
                &[&self.id, &d.now().0.saturating_add(pause)],
            )
            .map(|_| ())
            .map_err(|e| pg(&e))
        })
    }
    fn is_over(&self, now: i64, watched: bool) -> bool {
        if self.straight {
            return self.straight_is_over(now, watched);
        }
        if self.stage == "arrived" && !self.owes_all() {
            // Nobody waits for a bank or a shop that may still send it back. When nobody looks, `bounced` ends it.
            return watched;
        }
        !self.open() && self.stage != "arrived"
    }
    /// They paid the shop another way too, were told that this one comes back then, and don't have it yet.
    const fn owes_all(&self) -> bool {
        self.elsewhere && self.back == 0
    }
    /// What the bank had before this one went there for the first time, as `rail.rs` notes it for a shop.
    pub(super) fn note_head(&self, d: &Deps<'_>, answer: &Json) -> Result<(), Refusal> {
        let (has, day) = (rail::whole(answer, "orders")?, field(answer, "day")?);
        with(d.store(), |c| {
            c.execute(
                "UPDATE bank.bank_orders SET head=$2,sent_day=$3 WHERE id=$1::text::uuid AND head IS NULL AND NOT attempted",
                &[&self.id, &has, &day],
            )
            .map(|_| ())
            .map_err(|e| pg(&e))
        })
    }
    /// A shop's rupiah were set aside for it at the partner.
    pub(super) fn give_back(&self, bank: &Bank) {
        if self.code.is_some() {
            bank.give_back(&self.id);
        }
    }
    /// The money came back after it had arrived: the bank sent it back, or the partner took the sale back. What is left of its dollars goes to the wallet, once.
    fn bounced(&mut self, bank: &Bank, d: &Deps<'_>) -> Result<Next, Refusal> {
        let (answer, _) = self.look_up(d, bank)?;
        let now = d.now().0;
        if field(&answer, "state")? != "returned" || !self.is_this(&answer, "returned")? {
            let (lasts, pause) = if self.code.is_some() {
                (TAKES_BACK_MS, rests_for(self.arrived, now))
            } else {
                (BOUNCES_MS, HOUR_MS)
            };
            // Only an answer after that time ends it. While the bank is silent, it may have sent it back.
            if now > self.arrived.unwrap_or(now).saturating_add(lasts) {
                self.save_at(d, "arrived", i64::MAX)?;
                return Ok(Next::Rests);
            }
            self.save_at(d, "arrived", now.saturating_add(pause))?;
            return Ok(Next::Later);
        }
        self.note_taken_back(d, when(&answer, "returned").unwrap_or(now))?;
        // Whoever had paid another way has all of it back already.
        let left = if self.elsewhere {
            0
        } else {
            self.left_to_return(d)?
        };
        if left > 0 && !bank.dollars_back(d, &self.id, &another(&self.id, 1), left, false)? {
            self.rests(d, SETTLES_MS)?;
            return Ok(Next::Later);
        }
        // Paid twice or not, the shop has no rupiah of it any more that somebody here could ask for.
        rail::alarm(d, "paid_twice", &self.plan, None)?;
        self.save(d, "returned")?;
        Ok(Next::Again)
    }
    /// Written down before any dollars move: from here on the shop has nothing of it to give back, and the guest can't say any more that they paid another way.
    fn note_taken_back(&self, d: &Deps<'_>, at: i64) -> Result<(), Refusal> {
        with(d.store(), |c| {
            c.execute(
                "UPDATE bank.shop_payments SET came_ms=COALESCE(came_ms,$2) WHERE plan=$1::text::uuid",
                &[&self.plan, &at],
            )
            .map(|_| ())
            .map_err(|e| pg(&e))
        })
    }
    fn step(&mut self, bank: &Bank, d: &Deps<'_>, waits: bool) -> Result<Next, Refusal> {
        if self.straight {
            return self.straight_step(bank, d, waits);
        }
        if self.stage == "arrived" && !self.owes_all() {
            return self.bounced(bank, d);
        }
        if self.stage == "arrived" {
            let number = another(&self.id, 1);
            if !bank.dollars_back(d, &self.id, &number, self.debit, true)? {
                self.rests(d, SETTLES_MS)?;
                return Ok(Next::Later);
            }
            rail::paid_twice(d, &self.plan)?;
            let now = d.now().0;
            self.save_at(
                d,
                "arrived",
                now.saturating_add(rests_for(self.arrived, now)),
            )?;
            return Ok(Next::Rests);
        }
        let (offered, state) = match self.seen(d, None)? {
            Some((_, state)) if waits && state == "sending" => {
                self.seen(d, Some("sending"))?.ok_or_else(unavailable)?
            }
            Some(seen) => seen,
            None => return self.offer(bank, d),
        };
        match (self.stage.as_str(), state.as_str()) {
            // Without this it would stay open for ever, where its wallet never looked at it.
            ("waiting", "to_sign") if self.too_late(d.now().0) || self.nobody_signed(d.now().0) => {
                self.off(d)
            }
            (_, "unclear" | "to_sign" | "sending") => Ok(Next::Later),
            // It never left, and never will.
            (_, "missed") => {
                self.give_back(bank);
                self.save(d, "cancelled")?;
                Ok(Next::Again)
            }
            (_, "returned") => self.came_back(bank, d, &offered),
            // Its word got there, and only the answer to that was lost.
            ("submitting" | "review" | "cancelling", "paid") if self.code.is_none() => {
                self.save(d, "on_way")?;
                Ok(Next::Again)
            }
            ("on_way", "paid") => {
                if self.in_doubt(d.now().0) {
                    rail::settled_late(d, &self.plan)?;
                }
                // Somebody who has paid another way is looked at once more.
                let again = if self.owes_all() {
                    0
                } else {
                    d.now().0.saturating_add(HOUR_MS)
                };
                self.save_at(d, "arrived", again)?;
                Ok(Next::Again)
            }
            ("waiting", "held") => {
                // Whether it may go is asked in `word`, right before the partner is.
                self.save(d, "submitting")?;
                Ok(Next::Again)
            }
            // Its word is there, and the network doesn't have it yet.
            ("on_way" | "cancelling", "held") if field(&offered, "said").is_ok() => {
                if waits {
                    self.seen(d, Some("held"))?;
                }
                Ok(Next::Later)
            }
            ("waiting", _) => Err(unavailable()),
            _ => self.word(bank, d, &offered),
        }
    }
    /// What became of the dollars. None: it was never offered.
    pub(super) fn seen(
        &self,
        d: &Deps<'_>,
        not: Option<&str>,
    ) -> Result<Option<(Json, String)>, Refusal> {
        let mut ask = vec![("id".to_owned(), Json::str(&self.id))];
        if let Some(not) = not {
            ask.push(("not".to_owned(), Json::str(not)));
        }
        let spends = d.w.spends.as_ref().ok_or_else(unavailable)?;
        match spends.ask("/seen", Json::Object(ask).compact()) {
            Said::Yes(offered) => {
                let state = field(inner(&offered, "spend")?, "state")?.to_owned();
                Ok(Some((offered, state)))
            }
            Said::No(code) if code == "personal_pay.not_found" => Ok(None),
            _ => Err(unavailable()),
        }
    }
    /// A bill at a desk has longer than one at a till, but not for ever.
    fn nobody_signed(&self, now: i64) -> bool {
        self.code.is_none() && now >= self.due.saturating_add(super::bill::SIGNS_MS)
    }
    /// From here on their yes is refused, unless it is there already.
    pub(super) fn off(&self, d: &Deps<'_>) -> Result<Next, Refusal> {
        let spends = d.w.spends.as_ref().ok_or_else(unavailable)?;
        match spends.ask("/off", Json::obj([("id", Json::str(&self.id))]).compact()) {
            Said::Yes(_) => Ok(Next::Again),
            _ => Err(unavailable()),
        }
    }
    pub(super) fn offer(&mut self, bank: &Bank, d: &Deps<'_>) -> Result<Next, Refusal> {
        let spends = d.w.spends.as_ref().ok_or_else(unavailable)?;
        let offer = self.offer.clone().ok_or_else(invalid)?;
        match spends.ask("", offer) {
            Said::Yes(_) => Ok(Next::Again),
            // It was never there, so nothing can have left.
            Said::No(_) if self.stage == "waiting" => {
                self.give_back(bank);
                self.save(d, "cancelled")?;
                Ok(Next::Again)
            }
            _ => Err(unavailable()),
        }
    }
    /// The partner is asked to pay, or to say that it never will, and its word goes to the contract.
    fn word(&mut self, bank: &Bank, d: &Deps<'_>, offered: &Json) -> Result<Next, Refusal> {
        let payment = payment_of(offered)?;
        let (mut answer, head) = self.look_up(d, bank)?;
        if field(&answer, "ref")? != self.id {
            return Err(invalid());
        }
        if field(&answer, "state")? == "missing" {
            if self.stage == "submitting" {
                let allowed = may_pay(d, &self.user);
                // Read last, so that nothing between the two is missed.
                let history = d.t.w.lock.pauses(&self.user, d.now().0).ok();
                match self.verdict(d, history.as_ref(), allowed)? {
                    Verdict::Goes => {}
                    // Its dollars come back as with every other one that isn't paid.
                    Verdict::Stops | Verdict::RanOut => self.save(d, "cancelling")?,
                }
            }
            answer = match self.stage.as_str() {
                "submitting" => self.hand_over(d, bank, &answer, head, Some(&payment))?,
                "cancelling" => self.confirm_stop(d, bank, &answer, head, Some(&payment))?,
                _ => return Ok(Next::Later),
            };
        }
        let state = field(&answer, "state")?.to_owned();
        let is_it = state == "cancelled" && field(&answer, "ref")? == self.id
            || state != "cancelled" && state != "review" && self.is_this(&answer, &state)?;
        let said = match state.as_str() {
            "arrived" if is_it => "made",
            "stopped" | "returned" | "cancelled" if is_it => "not_made",
            "accepted" | "on_way" if is_it => return Ok(Next::Later),
            _ => {
                // Nobody knows what the partner did. Its dollars come back by themselves if it never says.
                self.save(d, "review")?;
                return Ok(Next::Later);
            }
        };
        self.note_times(&answer);
        let Ok(signature) = field(&answer, "signature") else {
            return Err(unavailable());
        };
        let spends = d.w.spends.as_ref().ok_or_else(unavailable)?;
        let word = Json::obj([
            ("id", Json::str(&self.id)),
            ("said", Json::str(said)),
            ("signature", Json::str(signature)),
        ]);
        let Said::Yes(_) = spends.ask("/said", word.compact()) else {
            return Err(unavailable());
        };
        self.save(
            d,
            if said == "made" {
                "on_way"
            } else {
                "cancelling"
            },
        )?;
        Ok(Next::Again)
    }
    /// The dollars are in the wallet again. If the partner has paid all the same, its word came too late, and somebody here has to hear of it.
    fn came_back(&mut self, bank: &Bank, d: &Deps<'_>, offered: &Json) -> Result<Next, Refusal> {
        let (mut answer, head) = self.look_up(d, bank)?;
        if field(&answer, "state")? == "missing" {
            if self.stage != "cancelling" {
                self.save(d, "cancelling")?;
            }
            answer = self.confirm_stop(d, bank, &answer, head, Some(&payment_of(offered)?))?;
        }
        if field(&answer, "state")? == "arrived" {
            self.note_times(&answer);
            rail::alarm(
                d,
                "partner_unpaid",
                &self.plan,
                Some(&format!(
                    "Payment {} was made, and its dollars had gone back to the customer by then. The partner that made it hasn’t got them.",
                    self.id
                )),
            )?;
        }
        self.save(d, "returned")?;
        Ok(Next::Again)
    }
}

impl Bank {
    /// Back to the wallet it was paid from, out of the partner's and our part together. Ok: they are there, and true once no block can take them away again.
    /// Otherwise, and until it is true, it is asked again later, under the same number, for as long as it takes: whoever gave the rupiah back was told that the
    /// dollars come. After an hour somebody here hears of it. `elsewhere`: the shop gave no rupiah back for it.
    pub(in super::super) fn dollars_back(
        &self,
        d: &Deps<'_>,
        paid: &str,
        number: &str,
        cents: i64,
        elsewhere: bool,
    ) -> Result<bool, Refusal> {
        let (from, since, came) = with(d.store(), |c| {
            c.query_one(
                "INSERT INTO bank.dollars_back(number,paid,since_ms) VALUES($1::text::uuid,$2::text::uuid,$3)
                 ON CONFLICT(number) DO UPDATE SET number=EXCLUDED.number
                 RETURNING missed,since_ms,(SELECT f.came FROM bank.shop_refunds f WHERE f.ref=$1::text::uuid)",
                &[&number, &paid, &d.now().0],
            )
            .map(|r| {
                let missed = u32::try_from(r.get::<_, i32>(0)).unwrap_or(0);
                (missed, r.get::<_, i64>(1), r.get::<_, Option<String>>(2))
            })
            .map_err(|e| pg(&e))
        })?;
        for n in from..from.saturating_add(AT_ONCE) {
            match self.back_under(
                d,
                (paid, number),
                (&another(number, n), came.as_deref()),
                cents,
                elsewhere,
            ) {
                Ok(Some(sure)) => return rail::dollars_there(d, paid, number).map(|()| sure),
                // That one never arrives any more, whatever happens. Nothing else may take us past it.
                Ok(None) => with(d.store(), |c| {
                    c.execute(
                        "UPDATE bank.dollars_back SET missed=GREATEST(missed,$2) WHERE number=$1::text::uuid",
                        &[&number, &i32::try_from(n.saturating_add(1)).unwrap_or(i32::MAX)],
                    )
                    .map(|_| ())
                    .map_err(|e| pg(&e))
                })?,
                Err(waits) => {
                    if d.now().0 > since.saturating_add(HOUR_MS) {
                        rail::dollars_late(d, paid, number, cents)?;
                    }
                    return Err(waits);
                }
            }
        }
        Err(unavailable())
    }
    /// Under one number. Some: they are there, and whether for good. None: it can never arrive under it, and only then another number may be tried. While nobody
    /// knows, it is an error, however long that takes: under another number they could arrive twice. `came`: the partner sent them itself, in this
    /// transaction.
    fn back_under(
        &self,
        d: &Deps<'_>,
        (paid, number): (&str, &str),
        (refund, came): (&str, Option<&str>),
        cents: i64,
        elsewhere: bool,
    ) -> Result<Option<bool>, Refusal> {
        let spends = d.w.spends.as_ref().ok_or_else(unavailable)?;
        let mut ask = Json::obj([
            ("id", Json::str(paid)),
            ("refund", Json::str(refund)),
            ("amount", Json::str(dollars(cents))),
            ("reason", Json::str(number)),
        ]);
        if let (Some(came), Json::Object(fields)) = (came, &mut ask) {
            fields.push(("transaction".to_owned(), Json::str(came)));
        }
        for _ in 0..8 {
            let Said::Yes(said) = spends.ask("/refund", ask.compact()) else {
                return Err(unavailable());
            };
            let stands = inner(&said, "refund")?;
            match field(stands, "state")? {
                "arrived" => return Ok(Some(stands.get("final") == Some(&Json::Bool(true)))),
                "missed" => return Ok(None),
                "to_sign" => {
                    let to_sign = inner(inner(&said, "toSign")?, "typedData")?;
                    let word = self.ask(Json::obj([
                        ("op", Json::str("dollars")),
                        ("ref", Json::str(number)),
                        ("of", Json::str(paid)),
                        ("elsewhere", Json::Bool(elsewhere)),
                        ("toSign", to_sign.clone()),
                    ]))?;
                    let signed = Json::obj([
                        ("refund", Json::str(refund)),
                        ("signature", Json::str(field(&word, "signature")?)),
                    ]);
                    let Said::Yes(_) = spends.ask("/refund-signed", signed.compact()) else {
                        return Err(unavailable());
                    };
                }
                _ => std::thread::sleep(Duration::from_millis(500)),
            }
        }
        Err(unavailable())
    }
}
