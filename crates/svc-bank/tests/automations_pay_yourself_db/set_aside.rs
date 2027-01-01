//! Rent set aside in Spending, whose owner's other dollars have since gone home into their own wallet: each way the due day can go.
use super::super::{AutomationsWiring, Trade, realised};
use super::*;
use crate::card_ops_kit::INTERNAL;
use service_kit::{json, money::format_amount, server::Request};
use std::sync::{Arc, Mutex};
use svc_bank::automations::own_moves::{self, delivery::Delivery};
use svc_bank::partner::payouts_account;

const DUE: &str = "2027-01-12T01:00:00Z";
const WALLET: &str = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";

/// What has arrived in the owner's wallet, each move once. The answer to the next one can get lost.
#[derive(Default)]
struct Arrived {
    moves: Vec<(String, String)>,
    loses_next: bool,
}
#[derive(Clone, Default)]
struct Wallet(Arc<Mutex<Arrived>>);
impl Delivery for Wallet {
    fn deliver(&self, key: &str, _: &str, _: &str, amount: &str) -> Result<String, String> {
        let mut w = self.0.lock().unwrap();
        let n = w
            .moves
            .iter()
            .position(|(k, _)| k == key)
            .unwrap_or_else(|| {
                w.moves.push((key.to_owned(), amount.to_owned()));
                w.moves.len() - 1
            });
        if std::mem::take(&mut w.loses_next) {
            return Err("the answer got lost".to_owned());
        }
        Ok(format!("0x{:064x}", n + 1))
    }
}
impl Wallet {
    fn got(&self) -> Vec<String> {
        self.0
            .lock()
            .unwrap()
            .moves
            .iter()
            .map(|m| m.1.clone())
            .collect()
    }
}

struct Case {
    k: Kit,
    payee: String,
    id: String,
    amount: &'static str,
    wallet: Wallet,
}

/// The day the money was set aside, and the night the rest went home.
fn moved(bank: &PretendBank, amount: &'static str, minor: &str, rest: &str) -> Option<Case> {
    let (mut k, payee) = setup(bank, true)?;
    let wallet = Wallet::default();
    let mut wiring = AutomationsWiring::none();
    wiring.pay_yourself.realised = Some(Box::new(Trade(
        Arc::new(Mutex::new((realised("0", &[]), Vec::new()))),
        Arc::new(Mutex::new(None)),
    )));
    wiring.own_moves = own_moves::Wiring {
        deliver: Some(Box::new(wallet.clone())),
        sanctions: Some("*:0x00000000000000000000000000000000005a1c7d".to_owned()),
        deposits: None,
        at_home: true,
    };
    k.door = k.door.with_automations(wiring);
    let id = uuid();
    let c = Case {
        k,
        payee,
        id,
        amount,
        wallet,
    };
    for part in [amount, rest] {
        c.k.money().fund(HOLDER, None, "USDC", part);
    }
    CLOCK.set(at("2027-01-01T04:21:43Z"));
    c.decide("reserve", "").unwrap();
    let mut plan = change(
        &change(&rent(&c.id, &c.payee, minor), "cadence", "once"),
        "times",
        "1",
    );
    plan = change(&plan, "firstMs", &at(DUE).to_string());
    if let Json::Object(fields) = &mut plan {
        fields.retain(|(name, _)| !matches!(name.as_str(), "nextMs" | "timeZone"));
    }
    let set = call(&c.k, HOLDER, CUSTOMER, "bankPay.schedule", &plan).ok();
    assert_eq!(text(&set, "stage"), "reserved");
    assert_eq!((c.free(), c.aside()), (rest.to_owned(), amount.to_owned()));
    CLOCK.set(at("2027-01-01T18:02:00Z"));
    let first = uuid();
    assert_eq!(c.home(&first, rest), 200);
    assert_eq!(c.home(&first, rest), 200);
    // Nobody takes what is set aside home with the rest.
    assert_eq!(c.home(&uuid(), amount), 409);
    assert_eq!(c.wallet.got(), [rest]);
    assert_eq!((c.free(), c.aside()), ("0".to_owned(), amount.to_owned()));
    Some(c)
}

impl Case {
    fn free(&self) -> String {
        self.k.money().holds(HOLDER, None, "USDC")
    }
    fn aside(&self) -> String {
        let pot = format!("bill:{}", self.id);
        self.k.money().holds(HOLDER, Some(&pot), "USDC")
    }
    /// What has gone to the landlord, out of everybody's Spending.
    fn paid(&self) -> String {
        let partner = self.k.money().0.lock();
        format_amount(partner.book.amount(&payouts_account("USDC")))
    }
    fn went(&self) -> usize {
        let key = format!("dated-bill:{}:pay", self.id);
        self.k.money().moves(&key).len()
    }
    fn order(&self) -> Json {
        let all = orders(&self.k);
        assert_eq!(all.len(), 1);
        all[0].clone()
    }
    fn stage(&self) -> String {
        text(&self.order(), "stage")
    }
    /// The stack's own tool, as it brings home what lies free.
    fn home(&self, id: &str, amount: &str) -> u16 {
        let body = format!(
            r#"{{"owner":"{HOLDER}","moveId":"{id}","wallet":"{WALLET}","amount":"{amount}"}}"#
        );
        let seconds = clock().0.div_euclid(1000);
        let mut headers =
            service_kit::s2s::legacy_headers("local-test-stack", INTERNAL, &body, seconds).unwrap();
        headers.push(("content-type".to_owned(), "application/json".to_owned()));
        let request = Request {
            method: "POST",
            url: "/test-partner/home",
            headers: &headers,
            body: &body,
        };
        let said = self
            .k
            .door
            .handle_from(&request, "req-set-aside", "127.0.0.1");
        assert!(json::parse(&said.body).is_ok());
        said.status
    }
    fn decide(&self, action: &str, pause: &str) -> Result<Json, u16> {
        let mut ask = Json::obj([
            ("action", Json::str(action)),
            ("id", Json::str(&self.id)),
            ("name", Json::str("Rent")),
            ("amount", Json::str(self.amount)),
            ("dueAt", Json::str(Instant(at(DUE)).iso())),
        ]);
        if let (false, Json::Object(fields)) = (pause.is_empty(), &mut ask) {
            fields.push(("pause".to_owned(), Json::str(pause)));
            fields.push(("account".to_owned(), Json::str(&self.payee)));
        }
        let said = call(&self.k, HOLDER, CUSTOMER, "payYourself.bill", &ask);
        if said.0 == 200 {
            Ok(said.ok())
        } else {
            Err(said.0)
        }
    }
    fn cancel(&self) -> u16 {
        let ask = Json::obj([("id", Json::str(&self.id))]);
        call(&self.k, HOLDER, CUSTOMER, "bankPay.cancel", &ask).0
    }
    fn is_paid_once(&self, rest: &str) {
        for date in [
            "2027-01-12T01:05:00Z",
            "2027-01-13T12:00:00Z",
            "2027-01-20T01:00:00Z",
        ] {
            go(&self.k, at(date).max(clock().0));
            assert_eq!(self.went(), 1);
            assert_eq!(self.paid(), self.amount);
            assert_eq!(
                (self.free(), self.aside()),
                ("0".to_owned(), "0".to_owned())
            );
        }
        assert_eq!(self.stage(), "arrived");
        assert_ne!(self.cancel(), 200);
        assert_eq!(self.home(&uuid(), self.amount), 409);
        assert_eq!(self.wallet.got(), [rest]);
    }
    /// The freed dollars lie in Spending, go home once, and the day passes without a payment.
    fn comes_home_once(&self, rest: &str) {
        assert_eq!(self.stage(), "cancelled");
        assert_eq!(
            (self.free(), self.aside()),
            (self.amount.to_owned(), "0".to_owned())
        );
        let back = uuid();
        self.wallet.0.lock().unwrap().loses_next = true;
        assert_eq!(self.home(&back, self.amount), 500);
        assert_eq!(self.home(&back, self.amount), 200);
        assert_eq!(self.home(&back, self.amount), 200);
        assert_eq!(self.home(&uuid(), self.amount), 409);
        go(&self.k, at("2027-01-14T01:00:00Z"));
        assert_eq!(self.wallet.got(), [rest, self.amount]);
        assert_eq!(
            (self.free(), self.aside(), self.paid()),
            ("0".to_owned(), "0".to_owned(), "0".to_owned())
        );
        assert_eq!(self.stage(), "cancelled");
        assert_eq!(self.went(), 0);
    }
    fn freeze(self, periods: Vec<(i64, Option<i64>)>, frozen: bool) -> Case {
        Case {
            k: identity(self.k, periods, frozen),
            ..self
        }
    }
}
fn go(k: &Kit, now: i64) {
    CLOCK.set(now);
    k.door.run_bank_orders().unwrap();
}

#[test]
fn rent_set_aside_before_the_move_is_paid_once_on_its_day() {
    for (amount, minor, rest) in [("5", "500", "6.27"), ("200", "20000", "294.5")] {
        let bank = PretendBank::start();
        let Some(c) = moved(&bank, amount, minor, rest) else {
            return;
        };
        go(&c.k, at(DUE) - 1);
        assert_eq!((c.stage(), c.went()), ("reserved".to_owned(), 0));
        go(&c.k, at(DUE));
        assert_eq!((c.stage(), c.went()), ("accepted".to_owned(), 1));
        bank.rehearse(&["clock", "31000"]);
        c.is_paid_once(rest);
    }
}

#[test]
fn rent_called_off_after_the_move_comes_home_once() {
    let bank = PretendBank::start();
    let Some(c) = moved(&bank, "200", "20000", "294.5") else {
        return;
    };
    CLOCK.set(at("2027-01-05T10:00:00Z"));
    assert_eq!(c.cancel(), 200);
    assert_eq!(c.cancel(), 200);
    c.comes_home_once("294.5");
}

#[test]
fn a_lost_answer_after_the_move_pays_rent_once() {
    for at_the_bank in [true, false] {
        let bank = PretendBank::start();
        let Some(c) = moved(&bank, "5", "500", "6.27") else {
            return;
        };
        if at_the_bank {
            bank.rehearse(&["lose", "submit", "1"]);
        } else {
            c.k.money().lose_next_reply(HOLDER);
        }
        go(&c.k, at(DUE));
        assert_eq!(c.free(), "0");
        assert_ne!(c.stage(), "cancelled");
        bank.rehearse(&["clock", "31000"]);
        c.is_paid_once("6.27");
    }
}

#[test]
fn rent_due_in_a_freeze_after_the_move_waits_for_its_owner() {
    for pays in [true, false] {
        let bank = PretendBank::start();
        let Some(c) = moved(&bank, "200", "20000", "294.5") else {
            return;
        };
        let (from, until) = (at("2027-01-11T20:00:00Z"), at("2027-01-12T10:00:00Z"));
        CLOCK.set(at(DUE));
        let c = c.freeze(vec![(from, None)], true);
        for minute in 0..3 {
            go(&c.k, at(DUE) + minute * 60_000);
            assert_eq!((c.stage(), c.went()), ("reserved".to_owned(), 0));
            assert_eq!((c.free(), c.aside()), ("0".to_owned(), "200".to_owned()));
        }
        CLOCK.set(until + 60_000);
        let c = c.freeze(vec![(from, Some(until))], false);
        go(&c.k, until + 120_000);
        assert_eq!((c.stage(), c.went()), ("reserved".to_owned(), 0));
        assert_eq!(text(&c.order(), "pause"), until.to_string());
        if pays {
            c.decide("resume", &until.to_string()).unwrap();
            assert!(c.decide("resume", &until.to_string()).is_err());
            go(&c.k, until + 180_000);
            bank.rehearse(&["clock", "31000"]);
            c.is_paid_once("294.5");
        } else {
            c.decide("release", &until.to_string()).unwrap();
            go(&c.k, until + 180_000);
            c.comes_home_once("294.5");
        }
    }
}
