#![allow(clippy::unwrap_used, clippy::expect_used, reason = "integration test")]
//! A guest's dollars go straight from their own wallet to a partner that takes them directly, and it pays the shop. The partner's connection runs for real
//! with a stand-in behind it. What svc-personal-pay says is played here: that it refuses a wrong address and looks at the network is tested there.
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{
    Answer, CUSTOMER, HOLDER, Kit, OTHER, Opts, call, count, text, uuid, with_settings,
};
use crate::new_guests_db::ask;
use crate::shop_alarms_db::kinds;
use crate::shop_days_db::{differences, looked};
use crate::shop_payments_db::{code_of, identity, scan, tick};
use crate::support::partner_of;
use crate::till_db::{joins, sales, till as opens_code};
use service_kit::{
    http::{Fetch, FetchError, HttpRequest, HttpResponse},
    json::{self, Json},
    s2s::CallSigner,
};
use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};
use svc_bank::automations::{Wiring, bank::Spends};

const MINUTE: i64 = 60_000;
const DAY: i64 = 86_400_000;

struct Spend {
    offer: Json,
    state: &'static str,
    landed: Option<String>,
    /// Everything that it was told, in order, and nothing twice.
    told: Vec<String>,
    /// What the partner sent back of it, by the number of each refund: how much, and in which transaction.
    refunds: BTreeMap<String, (String, String)>,
}
#[derive(Default)]
struct Book {
    all: BTreeMap<String, Spend>,
    /// The network shows what came back.
    shows_back: bool,
    /// The next answers to this get lost: it is done, and nobody hears of it.
    lose: u32,
    /// How often anybody asked about a payment.
    seen: u32,
}
#[derive(Clone)]
struct Wallet(Arc<Mutex<Book>>);

impl Spend {
    fn view(&self, id: &str) -> Json {
        let landed = self.landed.as_ref().map_or(Json::Null, |hash| {
            Json::obj([("hash", Json::str(hash)), ("url", Json::Null)])
        });
        let spend = [
            ("id", Json::str(id)),
            ("state", Json::str(self.state)),
            ("transaction", landed),
        ];
        Json::obj([("spend", Json::obj(spend)), ("askBefore", Json::Null)])
    }
}
impl Book {
    fn answer(&mut self, what: &str, ask: &Json) -> (u16, Json) {
        let id = text(ask, "id");
        if what.is_empty() {
            let spend = self.all.entry(id.clone()).or_insert_with(|| Spend {
                offer: ask.clone(),
                state: "to_sign",
                landed: None,
                told: Vec::new(),
                refunds: BTreeMap::new(),
            });
            assert!(spend.offer == *ask, "the same number for another payment");
            return (200, spend.view(&id));
        }
        let shows_back = self.shows_back;
        let Some(spend) = self.all.get_mut(&id) else {
            return (
                404,
                Json::obj([("code", Json::str("personal_pay.not_found"))]),
            );
        };
        match what {
            "/seen" => self.seen += 1,
            "/off" => {
                if spend.state == "to_sign" {
                    spend.state = "missed";
                }
            }
            "/told" => {
                let told = text(ask, "told");
                assert!(spend.landed.is_some(), "told of dollars that never left");
                if spend.told.last() != Some(&told) {
                    spend.told.push(told.clone());
                }
                if told == "paid" {
                    spend.state = "paid";
                }
                if told == "returned" {
                    assert!(text(ask, "transaction").starts_with("0x"));
                    spend.state = if shows_back { "returned" } else { "held" };
                }
            }
            "/refund" => {
                // Nobody of us can sign one of these, so without its transaction it would be asked for ever.
                let of = (text(ask, "amount"), text(ask, "transaction"));
                let was = spend
                    .refunds
                    .entry(text(ask, "refund"))
                    .or_insert(of.clone());
                assert_eq!(*was, of, "another transaction for the same refund");
                let state = if shows_back { "arrived" } else { "sending" };
                let refund = Json::obj([
                    ("state", Json::str(state)),
                    ("final", Json::Bool(shows_back)),
                ]);
                return (200, Json::obj([("refund", refund), ("toSign", Json::Null)]));
            }
            // Everything else is of dollars in our contract.
            _ => return (500, Json::str(what)),
        }
        (200, spend.view(&id))
    }
}
impl Fetch for Wallet {
    fn fetch(&self, req: &HttpRequest) -> Result<HttpResponse, FetchError> {
        let (_, what) = req.url.split_once("/s2s/v1/spends").unwrap();
        let mut book = self.0.lock().unwrap();
        let (status, body) = book.answer(what, &json::parse(req.body.as_ref().unwrap()).unwrap());
        if what == "/told" && book.lose > 0 {
            book.lose -= 1;
            return Ok(HttpResponse {
                status: 502,
                body: String::new(),
            });
        }
        Ok(HttpResponse {
            status,
            body: body.compact(),
        })
    }
}

struct Till {
    bank: PretendBank,
    k: Kit,
    wallet: Wallet,
    from: String,
}
struct Bill {
    code: String,
    payee: String,
    debit: String,
}
const MINOR: &str = "45000";

impl Till {
    /// The guest has no account at the bank that holds Spending. The partner knows them.
    fn opens() -> Option<Till> {
        let bank = PretendBank::connected("from-guest");
        let opts = Opts {
            lasts: true,
            partner: Some(partner_of(&[OTHER])),
            ..Opts::default()
        };
        let mut k = with_settings(opts, bank.settings())?;
        let wallet = Wallet(Arc::new(Mutex::new(Book {
            shows_back: true,
            ..Book::default()
        })));
        let signer = CallSigner::new("svc-bank", "svc-personal-pay", &"x".repeat(40), None);
        let mut wiring = Wiring::none();
        wiring.spends = Some(Spends::new(
            "http://wallets",
            signer,
            Box::new(wallet.clone()),
        ));
        let wired = identity(&k, false);
        k.door = k.door.with_transfers(wired).with_automations(wiring);
        k.db.client()
            .execute(
                "INSERT INTO bank.partner_guests(user_id,guest,since_ms) VALUES($1,'guest-known',1)",
                &[&HOLDER],
            )
            .unwrap();
        let Json::String(from) = bank.hand("from", &[]) else {
            return None;
        };
        // The rate is read, as on every stack before anybody scans.
        tick(&k);
        Some(Till {
            bank,
            k,
            wallet,
            from,
        })
    }
    fn price(&self, user: &str, payee: &str, code: &str) -> Json {
        let fields = [("payee", payee), ("minor", MINOR), ("shopCode", code)];
        ask(&self.k, user, "bankPay.quote", &fields).ok()
    }
    fn bill(&self) -> Bill {
        let code = code_of(&self.k, "Kopi Satu");
        let payee = text(&scan(&self.k, HOLDER, &code), "payee");
        let said = self.price(HOLDER, &payee, &code);
        let preview = said.get("preview").unwrap();
        assert_eq!(preview.get("straight"), Some(&Json::Bool(true)));
        assert_eq!(preview.get("notNow"), None, "{}", said.compact());
        // Nothing of dollars that never come to us is ours.
        assert_eq!(text(preview, "ours"), "0");
        // The partner's part is named, and with the rupiah at its rate it is the whole that leaves.
        let [minor, rate, debit, theirs] = [
            MINOR.to_owned(),
            text(preview, "perDollar"),
            text(&said, "debit"),
            text(preview, "theirs"),
        ]
        .map(|said| said.parse::<i64>().unwrap());
        assert!(theirs > 0);
        assert_eq!((minor * 100 + rate - 1) / rate + theirs, debit);
        Bill {
            debit: text(&said, "debit"),
            code,
            payee,
        }
    }
    fn presses_from(&self, id: &str, bill: &Bill, more: &[(&str, &str)]) -> Answer {
        let mut fields = vec![
            ("id", id),
            ("payee", &*bill.payee),
            ("minor", MINOR),
            ("currency", "IDR"),
            ("debit", &*bill.debit),
            ("fee", "0"),
            ("cadence", "once"),
            ("times", "1"),
            ("source", "new"),
            ("firstMs", "now"),
            ("shopCode", &*bill.code),
        ];
        fields.extend(more);
        ask(&self.k, HOLDER, "bankPay.schedule", &fields)
    }
    fn presses(&self, id: &str, bill: &Bill) -> Answer {
        self.presses_from(id, bill, &[("from", "wallet"), ("payer", &self.from)])
    }
    /// They press, their wallet signs, and the network shows the dollars at the address.
    fn pays(&self, bill: &Bill) -> String {
        let id = uuid();
        let said = self.presses(&id, bill).ok();
        assert_eq!(text(&said, "stage"), "waiting");
        self.signs(&id);
        id
    }
    fn signs(&self, id: &str) {
        let landed = self.sends(id);
        let mut book = self.wallet.0.lock().unwrap();
        let spend = book.all.get_mut(id).unwrap();
        (spend.landed, spend.state) = (Some(landed), "held");
    }
    /// The dollars of this payment go to its address, whether we know of it or not.
    fn sends(&self, id: &str) -> String {
        let book = self.wallet.0.lock().unwrap();
        let spend = book.all.get(id).unwrap();
        let (whole, cents) = text(&spend.offer, "amount")
            .split_once('.')
            .map(|(a, b)| (a.to_owned(), b.to_owned()))
            .unwrap();
        let sends = Json::obj([
            ("to", Json::str(text(&spend.offer, "partner"))),
            ("units", Json::str(format!("{whole}{cents}0000"))),
        ]);
        let Json::String(landed) = self.bank.hand("pays", &[&sends.compact()]) else {
            unreachable!("the wallet didn't pay")
        };
        landed
    }
    fn order(&self, id: &str) -> Json {
        let Json::Array(all) = call(&self.k, HOLDER, CUSTOMER, "bankPay.orders", &Json::Null).ok()
        else {
            return Json::Null;
        };
        all.iter()
            .find(|one| text(one, "plan") == id)
            .unwrap()
            .clone()
    }
    fn stage(&self, id: &str) -> String {
        text(&self.order(id), "stage")
    }
    /// The timer comes by.
    fn later(&self, ms: i64) {
        self.bank.hand("clock", &[&ms.to_string()]);
        tick(&self.k);
    }
    /// How long nobody asks about it.
    fn rests(&self, id: &str) -> i64 {
        let row = self
            .k
            .db
            .client()
            .query_one(
                "SELECT retry_ms FROM bank.bank_orders WHERE plan=$1::text::uuid",
                &[&id],
            )
            .unwrap();
        row.get::<_, i64>(0) - self.k.door.now().0
    }
    fn told(&self, id: &str) -> Vec<String> {
        let book = self.wallet.0.lock().unwrap();
        book.all.get(id).unwrap().told.clone()
    }
    fn is_open(&self, code: &str) -> bool {
        scan(&self.k, HOLDER, code).get("paid") == Some(&Json::Null)
    }
    /// Cents that are in the guest's wallet, as the network has it.
    fn has(&self) -> i64 {
        let said = self.bank.hand("wallet", &[]);
        text(&said, "balance").parse::<i64>().unwrap() / 10_000
    }
    fn is_explained(&self) {
        looked(&self.k);
        assert!(
            differences(&self.k).is_empty(),
            "{:?}",
            differences(&self.k)
        );
        // None of it ever stood in a book of ours.
        assert_eq!(count(&self.k, "SELECT count(*) FROM bank.dated_bills"), 0);
        assert_eq!(count(&self.k, "SELECT count(*) FROM bank.shop_booked"), 0);
    }
}

#[test]
fn the_shop_is_paid_once_and_only_the_partners_proof_says_so() {
    let Some(till) = Till::opens() else { return };
    let bill = till.bill();
    let (id, had) = (uuid(), till.has());
    // Without the wallet that signs the partner can give no address, and Spending can't pay it at all.
    assert_ne!(till.presses_from(&id, &bill, &[("from", "wallet")]).0, 200);
    assert_ne!(till.presses_from(&id, &bill, &[]).0, 200);
    for _ in 0..2 {
        let said = till.presses(&id, &bill).ok();
        assert_eq!(text(&said, "stage"), "waiting");
        assert_eq!(said.get("straight"), Some(&Json::Bool(true)));
    }
    let offer = till
        .wallet
        .0
        .lock()
        .unwrap()
        .all
        .get(&id)
        .unwrap()
        .offer
        .clone();
    assert_eq!(text(&offer, "ours"), "0.00");
    assert_eq!(text(&offer, "payer"), till.from);
    assert!(text(offer.get("straight").unwrap(), "signature").starts_with("0x"));
    assert_eq!(
        text(&offer, "amount").replace('.', ""),
        format!("{:0>3}", bill.debit)
    );

    till.signs(&id);
    till.bank.hand("silent", &["true"]);
    let said = till.presses(&id, &bill).ok();
    till.bank.hand("silent", &["false"]);
    // The dollars are there, and that is no "paid".
    assert_eq!(text(&said, "stage"), "submitting");
    assert!(till.told(&id).is_empty());
    assert!(!till.is_open(&bill.code));
    // The word gets through, and its answer doesn't.
    till.wallet.0.lock().unwrap().lose = 1;
    till.later(10_000);
    assert_eq!(till.stage(&id), "submitting");
    till.later(0);
    let paid = till.order(&id);
    assert_eq!(text(&paid, "stage"), "arrived");
    assert!(paid.get("arrivedMs").is_some());
    let priced = till.price(HOLDER, &bill.payee, &bill.code);
    assert_eq!(
        text(&paid, "theirs"),
        text(priced.get("preview").unwrap(), "theirs")
    );
    assert_eq!(till.told(&id), ["paid"]);
    assert_eq!((had - till.has()).to_string(), bill.debit);
    assert!(!till.is_open(&bill.code));
    // What is paid is looked at once in a round, and then not for an hour: it never keeps the payments of others waiting.
    let seen = || till.wallet.0.lock().unwrap().seen;
    let before = seen();
    till.later(0);
    assert_eq!(seen(), before + 1);
    assert!(till.rests(&id) > 50 * MINUTE);
    till.is_explained();
    assert!(kinds(&till.k).is_empty());
}

#[test]
fn dollars_on_their_way_back_say_until_when_and_are_back_only_in_the_wallet() {
    let Some(till) = Till::opens() else { return };
    let had = till.has();
    till.bank.hand("ends", &["\"returning\""]);
    let bill = till.bill();
    let id = till.pays(&bill);
    till.later(10_000);
    till.later(0);
    let back = till.order(&id);
    assert_eq!(text(&back, "stage"), "returning");
    let by: i64 = text(&back, "backByMs").parse().unwrap();
    let ahead = by - till.k.door.now().0;
    // It sends them after a day, and names a time 90 seconds later, by which they are there.
    let named = DAY + 90_000;
    assert!((named - MINUTE..named + MINUTE).contains(&ahead), "{ahead}");
    assert_eq!(till.told(&id), ["returning"]);
    assert!(till.rests(&id) > 30_000);
    // The shop has nothing of it by the partner's own word, so its bill can be paid again.
    assert!(till.is_open(&bill.code));
    till.is_explained();

    // The partner says that it has sent them, and the network doesn't show them yet.
    till.wallet.0.lock().unwrap().shows_back = false;
    till.later(DAY);
    assert_eq!(till.stage(&id), "returning");
    assert!(till.rests(&id) <= 5_000);
    till.wallet.0.lock().unwrap().shows_back = true;
    till.later(0);
    assert_eq!(till.stage(&id), "returned");
    assert_eq!(till.told(&id), ["returning", "returned"]);
    assert_eq!(till.has(), had);
    till.is_explained();
    assert!(kinds(&till.k).is_empty());
}

#[test]
fn rupiah_that_stay_with_the_partner_are_an_end_of_their_own() {
    let Some(till) = Till::opens() else { return };
    till.bank.hand("ends", &["\"kept\""]);
    let bill = till.bill();
    let id = till.pays(&bill);
    till.later(10_000);
    till.later(0);
    assert_eq!(till.stage(&id), "kept");
    assert_eq!(till.told(&id), ["kept"]);
    assert!(till.is_open(&bill.code));
    till.is_explained();
}

#[test]
fn silence_is_no_answer_and_nobody_pays_again_while_it_lasts() {
    let Some(till) = Till::opens() else { return };
    let bill = till.bill();
    let id = till.pays(&bill);
    till.bank.hand("silent", &["true"]);
    till.presses(&id, &bill).ok();
    till.k
        .db
        .client()
        .execute("UPDATE bank.bank_orders SET due_ms=due_ms-3600000", &[])
        .unwrap();
    for _ in 0..3 {
        till.later(MINUTE);
        let order = till.order(&id);
        assert_eq!(text(&order, "stage"), "submitting");
        assert_eq!(order.get("inDoubt"), Some(&Json::Bool(true)));
    }
    assert_ne!(till.presses(&uuid(), &bill).0, 200);
    // "I paid another way" would promise dollars that only the partner has.
    let other = ask(&till.k, HOLDER, "bankPay.shopElsewhere", &[("id", &id)]);
    assert_eq!(other.ok().get("elsewhere"), None);
    till.bank.hand("silent", &["false"]);
    // It answers again, and has said nothing about this one yet.
    assert!(!till.is_open(&bill.code), "offered a second time");
    assert_ne!(till.presses(&uuid(), &bill).0, 200);
    till.later(0);
    till.later(0);
    assert_eq!(till.stage(&id), "arrived");
    assert_eq!(till.told(&id), ["paid"]);
    till.is_explained();
}

#[test]
fn a_payment_that_the_partner_reverses_later_is_noticed() {
    let Some(till) = Till::opens() else { return };
    let had = till.has();
    let bill = till.bill();
    let id = till.pays(&bill);
    till.later(10_000);
    till.later(0);
    assert_eq!(till.stage(&id), "arrived");
    assert!(till.rests(&id) > 50 * MINUTE);
    till.bank.hand("back", &[&format!("\"{id}\"")]);
    // The partner's statement has it within the minute, and then nobody waits an hour to hear it. So the timer comes by here without asking about everything.
    for _ in 0..2 {
        till.k
            .db
            .client()
            .execute("UPDATE bank.shop_days SET checked_ms=0", &[])
            .unwrap();
        till.k.door.run_bank_orders().unwrap();
    }
    let order = till.order(&id);
    assert_eq!(text(&order, "stage"), "returned");
    // The receipt has both: it was paid, and it came back.
    assert!(order.get("arrivedMs").is_some());
    assert_eq!(till.told(&id), ["paid", "returned"]);
    assert_eq!(till.has(), had);
    till.is_explained();
}

// Catches: a sale that the partner reverses after the shop gave a part of it back, with its rest on its way for good or that part back twice.
#[test]
fn a_sale_reversed_after_a_part_brings_only_the_rest() {
    for is_lost in [false, true] {
        let Some(till) = Till::opens() else { return };
        joins(&till.k, OTHER, "Kopi Ubud", "Ubud").ok();
        till.bank.hand("givesBack", &["true"]);
        let had = till.has();
        let sale = uuid();
        let code = text(&opens_code(&till.k, OTHER, &sale, MINOR).ok(), "code");
        let payee = text(&scan(&till.k, HOLDER, &code), "payee");
        let debit = text(&till.price(HOLDER, &payee, &code), "debit");
        let id = till.pays(&Bill { code, payee, debit });
        till.later(10_000);
        till.later(0);
        assert_eq!(till.stage(&id), "arrived");
        assert!(sales(&till.k, OTHER).0);
        // The partner sends the part, and perhaps nobody hears of it before all the rest is back.
        if is_lost {
            till.bank.hand("lose", &["\"refund\""]);
        }
        let part = uuid();
        let back = || {
            let fields = [("id", &*part), ("sale", &*sale), ("minor", "15000")];
            text(
                &ask(&till.k, OTHER, "bankPay.tillRefund", &fields).ok(),
                "state",
            )
        };
        assert_eq!(back(), if is_lost { "checking" } else { "done" });
        assert!(till.has() < had);
        till.bank.hand("back", &[&format!("\"{id}\"")]);
        for _ in 0..3 {
            till.k
                .db
                .client()
                .batch_execute("UPDATE bank.bank_orders SET retry_ms=0; UPDATE bank.shop_refunds SET retry_ms=0")
                .unwrap();
            till.later(0);
        }
        assert_eq!(till.stage(&id), "returned");
        assert_eq!(back(), "done");
        assert_eq!(till.has(), had, "what was paid, and not a cent more");
        till.is_explained();
        assert!(kinds(&till.k).is_empty());
    }
}

#[test]
fn a_guest_whom_the_partner_doesnt_know_reads_it_with_the_price() {
    let Some(till) = Till::opens() else { return };
    let bill = till.bill();
    till.k
        .db
        .client()
        .execute("DELETE FROM bank.partner_guests", &[])
        .unwrap();
    let said = till.price(HOLDER, &bill.payee, &bill.code);
    let preview = said.get("preview").unwrap();
    assert_eq!(preview.get("notNow"), Some(&Json::Bool(true)));
    assert_eq!(text(preview, "why"), "guest");
    assert_ne!(till.presses(&uuid(), &bill).0, 200);
    assert!(till.wallet.0.lock().unwrap().all.is_empty());
}

#[test]
fn what_nobody_signs_ends_by_itself_and_dollars_that_never_come_back_ring() {
    let Some(till) = Till::opens() else { return };
    let bill = till.bill();
    let never = uuid();
    till.presses(&never, &bill).ok();
    let passes = |ms: i64| {
        till.k
            .db
            .client()
            .execute("UPDATE bank.bank_orders SET due_ms=due_ms-$1", &[&ms])
            .unwrap();
    };
    passes(3 * MINUTE);
    // Its address stands at the partner until that closes it. Before that nobody is told that it is over.
    till.bank.hand("silent", &["true"]);
    till.later(0);
    assert_eq!(till.stage(&never), "waiting");
    till.bank.hand("silent", &["false"]);
    till.later(0);
    assert_eq!(till.stage(&never), "cancelled");
    // Somebody sends the dollars there by hand all the same: they come back, and the shop isn't paid behind anybody's back.
    let had = till.has();
    till.sends(&never);
    till.later(DAY + MINUTE);
    assert_eq!(till.has(), had);
    assert_eq!(till.stage(&never), "cancelled");
    assert!(till.is_open(&bill.code));

    till.bank.hand("ends", &["\"returning\""]);
    let id = till.pays(&bill);
    till.later(10_000);
    till.later(0);
    assert_eq!(till.stage(&id), "returning");
    // The day is over on which they would have been back, and the network shows nothing.
    till.wallet.0.lock().unwrap().shows_back = false;
    till.k
        .db
        .client()
        .execute(
            "UPDATE bank.shop_payments SET back_by_ms=back_by_ms-$1 WHERE back_by_ms IS NOT NULL",
            &[&(4 * DAY)],
        )
        .unwrap();
    till.later(DAY);
    assert_eq!(till.stage(&id), "returning");
    assert!(kinds(&till.k).contains(&"guest_dollars".to_owned()));
    till.wallet.0.lock().unwrap().shows_back = true;
    till.later(0);
    assert_eq!(till.stage(&id), "returned");
    assert!(!kinds(&till.k).contains(&"guest_dollars".to_owned()));
}

#[test]
fn what_the_shop_gives_back_comes_from_the_partner_in_parts_and_each_once() {
    let Some(till) = Till::opens() else { return };
    joins(&till.k, OTHER, "Kopi Ubud", "Ubud").ok();
    till.bank.hand("givesBack", &["true"]);
    let had = till.has();
    let code = text(&opens_code(&till.k, OTHER, &uuid(), MINOR).ok(), "code");
    let sale = || sales(&till.k, OTHER).1.first().unwrap().clone();
    assert_ne!(sale().get("cashBack"), Some(&Json::Bool(true)));
    let payee = text(&scan(&till.k, HOLDER, &code), "payee");
    let debit = text(&till.price(HOLDER, &payee, &code), "debit");
    let id = till.pays(&Bill { code, payee, debit });
    // The till hears of the rupiah before our own look at that payment. It is that payment all the same, so it can go back.
    till.bank.hand("clock", &["10000"]);
    assert!(sale().get("arrivedMs") != Some(&Json::Null));
    till.later(0);
    assert_eq!(till.stage(&id), "arrived");

    let gives = |id: &str, minor: &str| {
        let of = text(&sale(), "id");
        let fields = [("id", id), ("sale", &*of), ("minor", minor)];
        ask(&till.k, OTHER, "bankPay.tillRefund", &fields)
    };
    let refunds = || {
        till.wallet
            .0
            .lock()
            .unwrap()
            .all
            .get(&id)
            .unwrap()
            .refunds
            .clone()
    };
    // The partner has done it and its answer gets lost, and then the network takes its time.
    till.wallet.0.lock().unwrap().shows_back = false;
    till.bank.hand("lose", &["\"refund\""]);
    let first = uuid();
    assert_eq!(text(&gives(&first, "15000").ok(), "state"), "checking");
    // Nobody heard the partner yet, so the receipt names what the shop asked for and no more (#23792).
    let asked = till.order(&id);
    assert!(text(&asked, "backAsked").parse::<i64>().unwrap() > 0);
    assert_eq!(asked.get("backOnWay"), None);
    till.later(0);
    for _ in 0..2 {
        let said = gives(&first, "15000").ok();
        assert_eq!(text(&said, "state"), "checking");
        assert!(said.get("onWayMs").is_some(), "{}", said.compact());
    }
    let heard = till.order(&id);
    assert_eq!(heard.get("backAsked"), None);
    let going = heard.get("backOnWay").unwrap();
    assert_eq!(text(going, "cents"), text(&asked, "backAsked"));
    assert_eq!(refunds().len(), 1);
    till.wallet.0.lock().unwrap().shows_back = true;
    till.later(0);
    assert_eq!(text(&gives(&first, "15000").ok(), "state"), "done");
    // The rest, and then nothing is left. To the cent everything is back, and the partner sent each part once.
    assert_ne!(gives(&uuid(), "30001").0, 200);
    assert_eq!(text(&gives(&uuid(), "30000").ok(), "state"), "done");
    assert_ne!(gives(&uuid(), "1").0, 200);
    assert_eq!((refunds().len(), till.has()), (2, had));
    till.is_explained();
    assert!(kinds(&till.k).is_empty());
}

/// What the till of the shop says about the last payment for its newest code.
fn at_till(till: &Till) -> (Json, Json, bool) {
    let (_, sales) = sales(&till.k, OTHER);
    let sale = sales.first().unwrap();
    let of = |name: &str| sale.get(name).cloned().unwrap_or(Json::Null);
    (of("unpaid"), of("paying"), of("arrivedMs") != Json::Null)
}
#[test]
fn the_shop_hears_that_a_payment_never_came_and_that_one_was_taken_back() {
    let Some(till) = Till::opens() else { return };
    joins(&till.k, OTHER, "Kopi Ubud", "Ubud").ok();
    let code = text(&opens_code(&till.k, OTHER, &uuid(), MINOR).ok(), "code");
    let scans = || {
        let payee = text(&scan(&till.k, HOLDER, &code), "payee");
        let debit = text(&till.price(HOLDER, &payee, &code), "debit");
        Bill {
            code: code.clone(),
            payee,
            debit,
        }
    };
    assert_eq!(at_till(&till), (Json::Null, Json::Bool(false), false));
    // The shop hears before anybody pays that nothing of it goes back from here.
    let (_, open) = sales(&till.k, OTHER);
    assert_eq!(
        open.first().unwrap().get("cashBack"),
        Some(&Json::Bool(true))
    );
    till.bank.hand("ends", &["\"returning\""]);
    let first = till.pays(&scans());
    // Somebody is at it, and nobody knows yet.
    assert_eq!(at_till(&till), (Json::Null, Json::Bool(true), false));
    till.later(10_000);
    till.later(0);
    assert_eq!(till.stage(&first), "returning");
    let missed = Json::str("missed");
    assert_eq!(at_till(&till), (missed, Json::Bool(false), false));

    // The same code is paid again, and this time it gets there.
    let second = till.pays(&scans());
    assert_eq!(at_till(&till).1, Json::Bool(true));
    till.later(0);
    // Here too the till asks before our own look.
    till.bank.hand("clock", &["10000"]);
    assert!(at_till(&till).2);
    till.later(0);
    assert_eq!(till.stage(&second), "arrived");
    assert_eq!(at_till(&till), (Json::Null, Json::Bool(false), true));
    // Its dollars never were with us, so nobody is promised any of them back.
    let (_, listed) = sales(&till.k, OTHER);
    let fields = [
        ("id", &*uuid()),
        ("sale", &*text(listed.first().unwrap(), "id")),
        ("minor", MINOR),
    ];
    let back = ask(&till.k, OTHER, "bankPay.tillRefund", &fields);
    assert_ne!(back.0, 200);
    assert_eq!(count(&till.k, "SELECT count(*) FROM bank.shop_refunds"), 0);

    till.bank.hand("back", &[&format!("\"{second}\"")]);
    till.later(0);
    assert_eq!(till.stage(&second), "returned");
    let reversed = Json::str("reversed");
    assert_eq!(at_till(&till), (reversed, Json::Bool(false), true));
}
