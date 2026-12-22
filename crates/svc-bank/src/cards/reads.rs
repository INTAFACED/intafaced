use std::collections::{BTreeMap, BTreeSet};
use std::sync::Mutex;

use service_kit::json::Json;
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::time::Instant;

use super::core::text;
use super::terms::PartnerTerms;
use super::{Deps, own};
use crate::door::Ctx;
use crate::errors::Refusal;
use crate::partner::pay_in::{self, PayInRail};
use crate::partner::{CardStep, TestPartner, money_held_by};
use crate::spaces::space::{owner_list_limit, pg, with};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Figures {
    pub test: bool,
    pub mode: Option<String>,
    pub asset_id: String,
    pub available: Option<String>,
    pub held: Option<String>,
}

impl Figures {
    pub fn json(&self) -> Json {
        let opt = |v: &Option<String>| v.clone().map_or(Json::Null, Json::str);
        Json::obj([
            ("test", Json::Bool(self.test)),
            ("mode", opt(&self.mode)),
            ("assetId", Json::str(self.asset_id.clone())),
            ("available", opt(&self.available)),
            ("held", opt(&self.held)),
        ])
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HoldReport {
    pub test: bool,
    pub partner_ref: String,
    pub mode: String,
    pub status: String,
    pub amount: String,
    pub captured: String,
    pub released: String,
    pub open: String,
    pub expires_at: Option<String>,
    pub asset_id: Option<String>,
}

impl HoldReport {
    pub fn json(&self) -> Json {
        let mut f = vec![
            ("test".to_owned(), Json::Bool(self.test)),
            ("partnerRef".to_owned(), Json::str(self.partner_ref.clone())),
            ("mode".to_owned(), Json::str(self.mode.clone())),
            ("status".to_owned(), Json::str(self.status.clone())),
            ("amount".to_owned(), Json::str(self.amount.clone())),
            ("captured".to_owned(), Json::str(self.captured.clone())),
            ("released".to_owned(), Json::str(self.released.clone())),
            ("open".to_owned(), Json::str(self.open.clone())),
            (
                "expiresAt".to_owned(),
                self.expires_at.clone().map_or(Json::Null, Json::str),
            ),
        ];
        if let Some(a) = &self.asset_id {
            f.push(("assetId".to_owned(), Json::str(a.clone())));
        }
        Json::Object(f)
    }
}

pub trait HoldReads {
    fn figures(&self, user_id: &str, asset_id: &str) -> Result<Figures, Refusal>;
    fn hold_state(&self, hold_key: &str) -> Result<Option<HoldReport>, Refusal>;
}

pub fn hold_key(authorization_id: &str) -> String {
    format!("card.partner.hold:{authorization_id}")
}

pub const TEST_CARD_HOLD_DAYS: i64 = 7;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Book {
    pub drawn: bool,
    pub available: Amount,
    pub held: Amount,
    pub open: BTreeSet<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Hold {
    pub partner_ref: String,
    pub user_id: String,
    pub asset_id: String,
    pub mode: String,
    pub amount: Amount,
    pub expires_at: Instant,
    pub captured: Amount,
    pub released: Amount,
    pub expired: bool,
    pub drawn: bool,
}

impl Hold {
    pub(crate) fn open(&self) -> Amount {
        self.amount - self.captured - self.released
    }

    pub(crate) fn report(&self) -> HoldReport {
        let status = if self.expired {
            "expired"
        } else if self.captured > Amount::ZERO {
            "captured"
        } else if self.released > Amount::ZERO {
            "released"
        } else {
            "held"
        };
        HoldReport {
            test: true,
            partner_ref: self.partner_ref.clone(),
            mode: self.mode.clone(),
            status: status.to_owned(),
            amount: format_amount(self.amount),
            captured: format_amount(self.captured),
            released: format_amount(self.released),
            open: format_amount(self.open()),
            expires_at: Some(self.expires_at.iso()),
            asset_id: Some(self.asset_id.clone()),
        }
    }
}

#[derive(Debug, Default)]
pub struct CardHoldBook {
    pub books: BTreeMap<String, Book>,
    pub holds: BTreeMap<String, Hold>,
    pub answers: BTreeMap<String, (String, super::moves::partner_book::Kept)>,
}

pub(crate) fn book_id(user_id: &str, asset_id: &str) -> String {
    format!("{user_id}|{asset_id}")
}

#[derive(Clone, Copy)]
pub struct CardFunds<'a> {
    pub partner: Option<&'a TestPartner>,
    pub now: Instant,
}

impl CardFunds<'_> {
    pub fn available(&self, user_id: &str, asset_id: &str) -> Option<Amount> {
        self.partner?.lock().card_available(user_id, asset_id)
    }

    pub fn move_funds(
        &self,
        key: &str,
        step: CardStep,
        user_id: &str,
        asset_id: &str,
        amount: Amount,
    ) -> Result<(), Refusal> {
        match self.partner {
            Some(p) => p
                .lock()
                .card_move(key, step, user_id, asset_id, amount, self.now),
            None => Ok(()),
        }
    }
}

impl CardHoldBook {
    pub fn book_at(
        &mut self,
        terms: &PartnerTerms,
        user_id: &str,
        asset_id: &str,
        account: Option<Amount>,
    ) -> Option<&mut Book> {
        let id = book_id(user_id, asset_id);
        let has_account = account.is_some();
        let keep = self
            .books
            .get(&id)
            .is_some_and(|b| b.held > Amount::ZERO || !b.open.is_empty() || b.drawn == has_account);
        if !keep {
            if has_account {
                self.books.insert(
                    id.clone(),
                    Book {
                        drawn: true,
                        available: Amount::ZERO,
                        held: Amount::ZERO,
                        open: BTreeSet::new(),
                    },
                );
            } else if !self.books.contains_key(&id) {
                let available = parse_amount(terms.balance(asset_id)?).ok()?;
                self.books.insert(
                    id.clone(),
                    Book {
                        drawn: false,
                        available,
                        held: Amount::ZERO,
                        open: BTreeSet::new(),
                    },
                );
            }
        }
        self.books.get_mut(&id)
    }

    pub(crate) fn standing(
        &mut self,
        terms: &PartnerTerms,
        funds: &CardFunds<'_>,
        user_id: &str,
        asset_id: &str,
    ) -> Option<(Amount, Amount, bool)> {
        let account = funds.available(user_id, asset_id);
        let b = self.book_at(terms, user_id, asset_id, account)?;
        let free = if b.drawn {
            account.unwrap_or(Amount::ZERO)
        } else {
            b.available
        };
        Some((free, b.held, b.drawn))
    }

    pub(crate) fn spendable(
        &mut self,
        terms: &PartnerTerms,
        funds: &CardFunds<'_>,
        user_id: &str,
        asset_id: &str,
        credited: Amount,
    ) -> Option<(Amount, Amount)> {
        self.standing(terms, funds, user_id, asset_id)
            .map(|(free, held, drawn)| (if drawn { free } else { free + credited }, held))
    }

    pub(crate) fn hold_from(
        &mut self,
        funds: &CardFunds<'_>,
        user_id: &str,
        asset_id: &str,
        amount: Amount,
        key: &str,
    ) -> Result<bool, Refusal> {
        let id = book_id(user_id, asset_id);
        let drawn = self.books.get(&id).is_some_and(|b| b.drawn);
        if drawn {
            funds.move_funds(key, CardStep::Hold, user_id, asset_id, amount)?;
        }
        if let Some(b) = self.books.get_mut(&id) {
            if !drawn {
                b.available -= amount;
            }
            b.held += amount;
            b.open.insert(key.to_owned());
        }
        Ok(drawn)
    }

    pub(crate) fn give_back(
        &mut self,
        funds: &CardFunds<'_>,
        hold_key: &str,
        amount: Amount,
        key: &str,
        step: CardStep,
    ) -> Result<(), Refusal> {
        let Some(h) = self.holds.get(hold_key) else {
            return Ok(());
        };
        if h.drawn {
            return funds.move_funds(key, step, &h.user_id, &h.asset_id, amount);
        }
        if let Some(b) = self.books.get_mut(&book_id(&h.user_id, &h.asset_id))
            && !b.drawn
        {
            b.available += amount;
        }
        Ok(())
    }

    pub(crate) fn run_out(
        &mut self,
        key: &str,
        now: Instant,
        switch_expired: bool,
        funds: &CardFunds<'_>,
    ) -> Result<(), Refusal> {
        let Some(h) = self.holds.get(key) else {
            return Ok(());
        };
        if h.expired || h.captured > Amount::ZERO || h.open() == Amount::ZERO {
            return Ok(());
        }
        if now.0 < h.expires_at.0 && !switch_expired {
            return Ok(());
        }
        let back = h.open();
        let move_key = format!("{}:expired", h.partner_ref);
        let id = book_id(&h.user_id, &h.asset_id);
        self.give_back(funds, key, back, &move_key, CardStep::Release)?;
        if let Some(h) = self.holds.get_mut(key) {
            h.released += back;
            h.expired = true;
        }
        if let Some(b) = self.books.get_mut(&id) {
            b.held -= back;
            b.open.remove(key);
        }
        Ok(())
    }
}

pub struct TestCardHolds<'a> {
    pub book: &'a Mutex<CardHoldBook>,
    pub terms: &'a PartnerTerms,
    pub partner: Option<&'a TestPartner>,
    pub pay_in: Option<&'a PayInRail>,
    pub now: Instant,
}

impl TestCardHolds<'_> {
    pub fn funds(&self) -> CardFunds<'_> {
        CardFunds {
            partner: self.partner,
            now: self.now,
        }
    }

    pub(crate) fn switch_expired(&self, user_id: &str) -> bool {
        self.partner
            .is_some_and(|p| p.switches(user_id).card_hold == "expired")
    }

    pub(crate) fn credited(&self, user_id: &str, asset_id: &str) -> Amount {
        let mut sum: Amount = Amount::ZERO;
        if let Some(rail) = self.pay_in
            && asset_id == pay_in::ASSET
        {
            for k in rail.credits(user_id).0 {
                if k.available_at.is_some() {
                    sum += k.amount;
                }
            }
        }
        sum
    }

    pub(crate) fn lock(&self) -> std::sync::MutexGuard<'_, CardHoldBook> {
        self.book
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

impl HoldReads for TestCardHolds<'_> {
    fn figures(&self, user_id: &str, asset_id: &str) -> Result<Figures, Refusal> {
        let switch_expired = self.switch_expired(user_id);
        let credited = self.credited(user_id, asset_id);
        let funds = self.funds();
        let mut book = self.lock();
        let open: Vec<String> = book
            .books
            .get(&book_id(user_id, asset_id))
            .map(|b| b.open.iter().cloned().collect())
            .unwrap_or_default();
        for key in open {
            book.run_out(&key, self.now, switch_expired, &funds)?;
        }
        let figures = book
            .spendable(self.terms, &funds, user_id, asset_id, credited)
            .map(|(available, held)| (format_amount(available), format_amount(held)));
        Ok(Figures {
            test: true,
            mode: self.terms.custody_mode.clone(),
            asset_id: asset_id.to_owned(),
            available: figures.as_ref().map(|f| f.0.clone()),
            held: figures.map(|f| f.1),
        })
    }

    fn hold_state(&self, hold_key: &str) -> Result<Option<HoldReport>, Refusal> {
        let user = self.lock().holds.get(hold_key).map(|h| h.user_id.clone());
        let Some(user) = user else {
            return Ok(None);
        };
        let switch_expired = self.switch_expired(&user);
        let funds = self.funds();
        let mut book = self.lock();
        book.run_out(hold_key, self.now, switch_expired, &funds)?;
        Ok(book.holds.get(hold_key).map(Hold::report))
    }
}

pub fn test_card_holds<'a>(
    d: &'a Deps<'_>,
    book: &'a Mutex<CardHoldBook>,
) -> Option<TestCardHolds<'a>> {
    let partner = d.t.partner.partner.as_ref()?;
    let terms = d.issuer().sim_partner()?;
    Some(TestCardHolds {
        book,
        terms,
        partner: Some(partner),
        pay_in: d.t.partner.pay_in.as_ref(),
        now: d.now(),
    })
}

fn authorizations_list_limit(limit: Option<f64>) -> Result<i64, Refusal> {
    owner_list_limit(
        limit,
        "bank.card_authorizations_list_limit_unset",
        "cards.partnerHeld",
    )
}

fn amount_text(s: &str) -> Result<String, Refusal> {
    parse_amount(s).map(format_amount).map_err(Refusal::Other)
}

pub fn partner_held(
    d: &Deps<'_>,
    holds: Option<&dyn HoldReads>,
    card_id: &str,
    limit: Option<f64>,
) -> Result<Json, Refusal> {
    let card = super::read_card(d, card_id)?;
    let page = authorizations_list_limit(limit)?;
    let held_by = money_held_by(
        d.t.partner.partner.as_ref(),
        &card.user_id,
        &d.t.partner.custody_layer,
    );
    let rows: Vec<(String, String, String)> = with(d.store(), |c| {
        Ok(c.query(
            "SELECT id::text, authorization_ref, amount::text FROM bank.card_authorizations \
              WHERE card_id = $1::text::uuid AND money_book = 'partner' AND decision = 'approved' \
                AND partner_hold_ref IS NOT NULL \
              ORDER BY decided_at DESC \
              LIMIT $2",
            &[&card.id, &page],
        )
        .map_err(|e| pg(&e))?
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get(2)))
        .collect())
    })?;
    let mut authorizations = Vec::with_capacity(rows.len());
    for (id, reference, amount) in rows {
        let report = match holds {
            Some(h) => h
                .hold_state(&hold_key(&id))?
                .map_or(Json::Null, |r| r.json()),
            None => Json::Null,
        };
        authorizations.push(Json::obj([
            ("authorizationId", Json::str(id)),
            ("authorizationRef", Json::str(reference)),
            ("amount", Json::str(amount_text(&amount)?)),
            ("report", report),
        ]));
    }
    let figures = match holds {
        Some(h) => h.figures(&card.user_id, &card.asset_id)?.json(),
        None => Json::Null,
    };
    Ok(Json::obj([
        ("heldBy", Json::str(held_by)),
        ("figures", figures),
        ("authorizations", Json::Array(authorizations)),
    ]))
}

fn principal_user<'a>(ctx: &'a Ctx<'_>) -> &'a str {
    ctx.principal
        .map(|p| p.user_id.as_str())
        .unwrap_or_default()
}

pub fn answer(d: &Deps<'_>, ctx: &Ctx<'_>) -> Option<Result<Json, Refusal>> {
    if ctx.call.path != "cards.partnerHeld" {
        return None;
    }
    let card_id = text(&ctx.input, "cardId");
    let limit = ctx.input.get("limit").as_number();
    let test_holds = test_card_holds(d, &d.w.holds);
    let holds = test_holds.as_ref().map(|h| h as &dyn HoldReads);
    Some(own(d, principal_user(ctx), card_id).and_then(|_| partner_held(d, holds, card_id, limit)))
}

#[cfg(test)]
mod tests {

    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;
    use crate::cards::terms::{CUSTODY_MODES, sim_partner_for};

    #[test]
    fn the_test_partner_card_book_runs_an_uncaptured_hold_out_at_its_time_and_reads_figures() {
        let terms = sim_partner_for(
            Some(r#"{"custodyMode":"partner_holds","spendFrom":["USDC"],"lossLiability":null,"reserve":null,"funder":null,"balances":{"USDC":"100"},"programmeFigures":null,"figuresAsOf":null,"fundingAssetId":null,"fundingOffers":null}"#),
            Some("test"),
            None,
        )
        .unwrap();
        let book = Mutex::new(CardHoldBook::default());
        let t0 = Instant(1_700_000_000_000);
        {
            let mut b = book.lock().unwrap();
            let bk = b.book_at(&terms, "u", "USDC", None).unwrap();
            bk.available -= parse_amount("40").unwrap();
            bk.held += parse_amount("40").unwrap();
            bk.open.insert(hold_key("a"));
            b.holds.insert(
                hold_key("a"),
                Hold {
                    partner_ref: format!("TEST-card-partner:{}", hold_key("a")),
                    user_id: "u".to_owned(),
                    asset_id: "USDC".to_owned(),
                    mode: "partner_holds".to_owned(),
                    amount: parse_amount("40").unwrap(),
                    expires_at: Instant(t0.0 + TEST_CARD_HOLD_DAYS * 86_400_000),
                    captured: Amount::ZERO,
                    released: Amount::ZERO,
                    expired: false,
                    drawn: false,
                },
            );
        }
        let at = |now: Instant| TestCardHolds {
            book: &book,
            terms: &terms,
            partner: None,
            pay_in: None,
            now,
        };
        let f = at(t0).figures("u", "USDC").unwrap();
        assert_eq!(
            (f.available.as_deref(), f.held.as_deref()),
            (Some("60"), Some("40"))
        );
        assert_eq!(
            at(t0).hold_state(&hold_key("a")).unwrap().unwrap().status,
            "held"
        );
        let later = Instant(t0.0 + TEST_CARD_HOLD_DAYS * 86_400_000);
        let f = at(later).figures("u", "USDC").unwrap();
        assert_eq!(
            (f.available.as_deref(), f.held.as_deref()),
            (Some("100"), Some("0"))
        );
        let r = at(later).hold_state(&hold_key("a")).unwrap().unwrap();
        assert_eq!(
            (r.status.as_str(), r.released.as_str(), r.open.as_str()),
            ("expired", "40", "0")
        );
        assert!(at(later).hold_state(&hold_key("b")).unwrap().is_none());
        assert_eq!(at(t0).figures("u", "BTC").unwrap().available, None);
        assert!(CUSTODY_MODES.contains(&f.mode.unwrap().as_str()));
    }

    mod drawn {

        use super::*;
        use crate::cards::terms::PartnerTerms;
        use crate::partner::{Funding, card_holds_account};

        const ADA: &str = "ada";

        fn amt(s: &str) -> Amount {
            parse_amount(s).unwrap()
        }

        fn terms() -> PartnerTerms {
            PartnerTerms {
                custody_mode: Some("partner_holds".to_owned()),
                spend_from: Some(vec!["USDC".to_owned()]),
                balances: Some(vec![("USDC".to_owned(), "100".to_owned())]),
                ..PartnerTerms::nothing_reported()
            }
        }

        fn fund(p: &TestPartner, id: &str, amount: &str) {
            p.lock()
                .fund(
                    ADA,
                    &Funding {
                        fund_id: id.to_owned(),
                        asset_id: "USDC".to_owned(),
                        amount: amt(amount),
                    },
                    Instant(1_700_000_000_000),
                )
                .unwrap();
        }

        fn main_of(p: &TestPartner) -> Option<Amount> {
            p.lock().card_available(ADA, "USDC")
        }

        fn hold(
            book: &Mutex<CardHoldBook>,
            terms: &PartnerTerms,
            funds: &CardFunds<'_>,
            key: &str,
            amount: &str,
        ) {
            let mut b = book.lock().unwrap();
            b.standing(terms, funds, ADA, "USDC").unwrap();
            let drawn = b.hold_from(funds, ADA, "USDC", amt(amount), key).unwrap();
            b.holds.insert(
                key.to_owned(),
                Hold {
                    partner_ref: format!("TEST-card-partner:{key}"),
                    user_id: ADA.to_owned(),
                    asset_id: "USDC".to_owned(),
                    mode: "partner_holds".to_owned(),
                    amount: amt(amount),
                    expires_at: Instant(funds.now.0 + TEST_CARD_HOLD_DAYS * 86_400_000),
                    captured: Amount::ZERO,
                    released: Amount::ZERO,
                    expired: false,
                    drawn,
                },
            );
        }

        fn release(book: &Mutex<CardHoldBook>, funds: &CardFunds<'_>, hold_key: &str, key: &str) {
            let mut b = book.lock().unwrap();
            let back = b.holds.get(hold_key).unwrap().open();
            b.give_back(funds, hold_key, back, key, CardStep::Release)
                .unwrap();
            b.holds.get_mut(hold_key).unwrap().released += back;
            let bk = b.books.get_mut(&book_id(ADA, "USDC")).unwrap();
            bk.held -= back;
            bk.open.remove(hold_key);
        }

        fn figures(holds: &TestCardHolds<'_>) -> (Option<String>, Option<String>) {
            let f = holds.figures(ADA, "USDC").unwrap();
            (f.available, f.held)
        }

        fn pair(a: &str, h: &str) -> (Option<String>, Option<String>) {
            (Some(a.to_owned()), Some(h.to_owned()))
        }

        #[test]
        fn a_drawn_card_reads_the_persons_partner_main_account_and_holds_from_it_once_per_key() {
            let terms = terms();
            let partner = TestPartner::new().unwrap();
            fund(&partner, "f-400", "400");
            let book = Mutex::new(CardHoldBook::default());
            let holds = TestCardHolds {
                book: &book,
                terms: &terms,
                partner: Some(&partner),
                pay_in: None,
                now: Instant(1_700_000_000_000),
            };
            assert_eq!(figures(&holds), pair("400", "0"));
            let funds = holds.funds();
            hold(&book, &terms, &funds, "card.partner.hold:a", "20");
            assert_eq!(main_of(&partner), Some(amt("380")));
            assert_eq!(figures(&holds), pair("380", "20"));
            funds
                .move_funds(
                    "card.partner.hold:a",
                    CardStep::Hold,
                    ADA,
                    "USDC",
                    amt("20"),
                )
                .unwrap();
            assert_eq!(main_of(&partner), Some(amt("380")));
            assert_eq!(
                partner.lock().book.amount(&card_holds_account("USDC")),
                amt("20")
            );
            release(
                &book,
                &funds,
                "card.partner.hold:a",
                "card.partner.release:a",
            );
            release(
                &book,
                &funds,
                "card.partner.hold:a",
                "card.partner.release:a",
            );
            assert_eq!(main_of(&partner), Some(amt("400")));
            assert_eq!(figures(&holds), pair("400", "0"));
            assert_eq!(
                partner.lock().book.amount(&card_holds_account("USDC")),
                Amount::ZERO
            );
        }

        #[test]
        fn a_drawn_card_spends_what_the_account_holds_and_nothing_beside_it() {
            let terms = terms();
            let partner = TestPartner::new().unwrap();
            fund(&partner, "f-1000", "1000");
            let funds = CardFunds {
                partner: Some(&partner),
                now: Instant(1_700_000_000_000),
            };
            let mut b = CardHoldBook::default();
            assert_eq!(
                b.spendable(&terms, &funds, ADA, "USDC", amt("7")),
                Some((amt("1000"), Amount::ZERO))
            );
            assert_eq!(
                b.spendable(&terms, &funds, "bob", "USDC", amt("7")),
                Some((amt("107"), Amount::ZERO))
            );
        }

        #[test]
        fn with_no_account_at_the_partner_the_card_keeps_the_test_figure() {
            let terms = terms();
            let partner = TestPartner::new().unwrap();
            let book = Mutex::new(CardHoldBook::default());
            let holds = TestCardHolds {
                book: &book,
                terms: &terms,
                partner: Some(&partner),
                pay_in: None,
                now: Instant(1_700_000_000_000),
            };
            assert_eq!(figures(&holds), pair("100", "0"));
            hold(&book, &terms, &holds.funds(), "card.partner.hold:a", "10");
            assert_eq!(figures(&holds), pair("90", "10"));
            assert_eq!(main_of(&partner), None);
            assert_eq!(partner.lock().book.moves_held(), 0);
            assert!(!book.lock().unwrap().books[&book_id(ADA, "USDC")].drawn);
        }

        #[test]
        fn a_drawn_hold_whose_time_ran_out_comes_back_to_the_account_once() {
            let terms = terms();
            let partner = TestPartner::new().unwrap();
            fund(&partner, "f-50", "50");
            let book = Mutex::new(CardHoldBook::default());
            let t0 = Instant(1_700_000_000_000);
            let at = |now: Instant| TestCardHolds {
                book: &book,
                terms: &terms,
                partner: Some(&partner),
                pay_in: None,
                now,
            };
            hold(&book, &terms, &at(t0).funds(), "card.partner.hold:a", "30");
            assert_eq!(main_of(&partner), Some(amt("20")));
            let later = Instant(t0.0 + TEST_CARD_HOLD_DAYS * 86_400_000);
            assert_eq!(figures(&at(later)), pair("50", "0"));
            assert_eq!(figures(&at(later)), pair("50", "0"));
            assert_eq!(main_of(&partner), Some(amt("50")));
            let r = at(later)
                .hold_state("card.partner.hold:a")
                .unwrap()
                .unwrap();
            assert_eq!((r.status.as_str(), r.released.as_str()), ("expired", "30"));
            let p = partner.lock();
            let expired = p
                .book
                .by_key("TEST-card-partner:card.partner.hold:a:expired")
                .unwrap();
            assert_eq!(
                (
                    expired.from.user_id.as_str(),
                    expired.to.user_id.as_str(),
                    expired.amount
                ),
                ("partner:card-holds", ADA, amt("30"))
            );
        }
    }
}
