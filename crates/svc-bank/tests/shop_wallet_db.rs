#![allow(clippy::unwrap_used, clippy::expect_used, reason = "integration test")]
//! A shop is paid straight from somebody's own wallet, by a guest who has no Spending at all. The pretend partner runs for real. Who keeps the dollars is
//! played here: it knows what svc-personal-pay promises, and its own tests are there. Every cent is counted after every story.
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{
    Answer, CUSTOMER, HOLDER, Kit, OTHER, Opts, call, count, text, uuid, with_settings,
};
use crate::new_guests_db::{ALL_DAY, ask, days_later, offer};
use crate::our_part_db::unexplained;
use crate::shop_alarms_db::{books, kinds, rings, settles};
use crate::shop_days_db::{differences, looked};
use crate::shop_payments_db::{code_of, identity, scan, tick};
use crate::shop_price_db::Trades;
use crate::support::partner_of;
use crate::till_days_db::stands;
use crate::till_db::{joins, sales, till};
use service_kit::{
    http::{Fetch, FetchError, HttpRequest, HttpResponse},
    json::{self, Json},
    money::parse_amount,
    s2s::CallSigner,
    time::Instant,
};
use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};
use svc_bank::automations::{Wiring, bank::Spends, pay_yourself};
use svc_bank::errors::Refusal;
use svc_bank::partner::{AccountRef, refuse};
use svc_bank::transfers::ports::{LockState, MemoryIdentity, Pauses, SecurityLock};

#[path = "shop_wallet_db/waits.rs"]
mod waits;

struct Waits {
    offer: Json,
    state: &'static str,
    said: Option<String>,
    /// Number, cents, state.
    back: Vec<(String, i64, &'static str)>,
}
#[derive(Default)]
struct Book {
    all: BTreeMap<String, Waits>,
    /// The next answers to this get lost: it is done, and nobody hears of it.
    lose: Option<(&'static str, u32)>,
    offers: u32,
    /// The network takes its time: so many more times a refund is asked about before it is there. None: it is there at once.
    slow: Option<u32>,
    /// The partner's word is there, and the network hasn't taken it yet: the payment stays as it was.
    waits_with_word: bool,
    /// The network could still take back the block that a refund lies in.
    unsure: bool,
}
/// What a wallet and the contract do, without either.
#[derive(Clone, Default)]
struct Wallet(Arc<Mutex<Book>>);

const HOUSE: &str = "0x00000000000000000000000000000000000000aa";
const DOLLAR: &str = "0x00000000000000000000000000000000000000dd";

fn cents(amount: &str) -> i64 {
    let (whole, part) = amount.split_once('.').unwrap_or((amount, "00"));
    whole.parse::<i64>().unwrap() * 100 + format!("{part:0<2}").parse::<i64>().unwrap()
}
fn cents_of(offer: &Json, name: &str) -> i64 {
    cents(&text(offer, name))
}
fn number(id: &str) -> String {
    format!("0x{}{}", id.replace('-', ""), "0".repeat(32))
}
fn no(status: u16, code: &str) -> (u16, Json) {
    (status, Json::obj([("code", Json::str(code))]))
}
impl Waits {
    fn view(&self, id: &str) -> Json {
        let soon = svc_bank::door::system_now().0 + 1_000_000;
        Json::obj([
            (
                "spend",
                Json::obj([("id", Json::str(id)), ("state", Json::str(self.state))]),
            ),
            ("payment", Json::str(number(id))),
            ("contract", Json::str(HOUSE)),
            ("chainId", Json::int(31337)),
            ("askBefore", Json::str(Instant(soon).iso())),
            ("said", self.said.clone().map_or(Json::Null, Json::str)),
        ])
    }
    fn amount(&self) -> i64 {
        cents(&text(&self.offer, "amount"))
    }
    /// One whose time ran out never goes, so it counts nowhere.
    fn gone_back(&self) -> i64 {
        let goes = self.back.iter().filter(|one| one.2 != "missed");
        goes.map(|one| one.1).sum()
    }
}
impl Book {
    fn refund_to_sign(&self, id: &str, n: usize) -> Json {
        let waits = self.all.get(id).unwrap();
        let (refund, cents, state) = waits.back.get(n).unwrap();
        let field = |name: &str, kind: &str| {
            Json::obj([("name", Json::str(name)), ("type", Json::str(kind))])
        };
        let fields = [
            ("from", "address"),
            ("to", "address"),
            ("value", "uint256"),
            ("validAfter", "uint256"),
            ("validBefore", "uint256"),
            ("nonce", "bytes32"),
        ];
        // One that gets lost runs out soon: the partner signs no other before.
        let until = svc_bank::door::system_now().0 / 1000 + if self.unsure { 1 } else { 600 };
        // The partner signs for its own part alone. Ours comes out of what we kept, in the same share, as the contract has it.
        let before: i64 = (waits.back.iter().take(n))
            .filter(|one| one.2 != "missed")
            .map(|one| one.1)
            .sum();
        let (all, ours) = (waits.amount(), cents_of(&waits.offer, "ours") * 10_000);
        let part = cents * 10_000 - (ours * (before + cents) / all - ours * before / all);
        let typed = Json::obj([
            (
                "domain",
                Json::obj([
                    ("name", Json::str("USD Coin")),
                    ("version", Json::str("2")),
                    ("chainId", Json::int(31337)),
                    ("verifyingContract", Json::str(DOLLAR)),
                ]),
            ),
            (
                "types",
                Json::obj([(
                    "ReceiveWithAuthorization",
                    Json::Array(fields.map(|(n, t)| field(n, t)).to_vec()),
                )]),
            ),
            ("primaryType", Json::str("ReceiveWithAuthorization")),
            (
                "message",
                Json::obj([
                    ("from", Json::str(text(&waits.offer, "partner"))),
                    ("to", Json::str(HOUSE)),
                    ("value", Json::str(part.to_string())),
                    ("validAfter", Json::str("0")),
                    ("validBefore", Json::str(until.to_string())),
                    ("nonce", Json::str(number(refund))),
                ]),
            ),
        ]);
        Json::obj([
            ("offered", waits.view(id)),
            (
                "refund",
                Json::obj([
                    ("id", Json::str(refund)),
                    ("state", Json::str(*state)),
                    ("final", Json::Bool(*state == "arrived" && !self.unsure)),
                ]),
            ),
            ("toSign", Json::obj([("typedData", typed)])),
        ])
    }
    fn answer(&mut self, what: &str, ask: &Json) -> (u16, Json) {
        let id = text(ask, "id");
        match what {
            "" => {
                self.offers += 1;
                let new = || Waits {
                    offer: ask.clone(),
                    state: "to_sign",
                    said: None,
                    back: Vec::new(),
                };
                let waits = self.all.entry(id.clone()).or_insert_with(new);
                if waits.offer != *ask {
                    return no(409, "personal_pay.id_used");
                }
                (200, waits.view(&id))
            }
            "/seen" => match self.all.get(&id) {
                Some(waits) => (200, waits.view(&id)),
                None => no(404, "personal_pay.not_found"),
            },
            "/off" => {
                let Some(waits) = self.all.get_mut(&id) else {
                    return no(404, "personal_pay.not_found");
                };
                if waits.state == "to_sign" {
                    waits.state = "missed";
                }
                (200, waits.view(&id))
            }
            "/said" => {
                assert!(text(ask, "signature").starts_with("0x"));
                let waits = self.all.get_mut(&id).unwrap();
                if waits.said == Some(text(ask, "said")) {
                    return (200, waits.view(&id));
                }
                if waits.state != "held" {
                    return no(409, "personal_pay.not_waiting");
                }
                let said = text(ask, "said");
                if !self.waits_with_word {
                    waits.state = if said == "made" { "paid" } else { "returned" };
                }
                waits.said = Some(said);
                (200, waits.view(&id))
            }
            "/refund" => {
                let (refund, cents) = (text(ask, "refund"), cents(&text(ask, "amount")));
                let waits = self.all.get_mut(&id).unwrap();
                let known = waits.back.iter().position(|one| one.0 == refund);
                let n = known.unwrap_or(waits.back.len());
                if known.is_none() {
                    // One after the other, as the real service has it.
                    if waits.state != "paid"
                        || waits
                            .back
                            .iter()
                            .any(|one| !matches!(one.2, "arrived" | "missed"))
                    {
                        return no(409, "personal_pay.not_refundable");
                    }
                    if waits.gone_back() + cents > waits.amount() {
                        return no(400, "personal_pay.amount_wrong");
                    }
                    waits.back.push((refund, cents, "to_sign"));
                }
                assert_eq!(
                    waits.back.get(n).unwrap().1,
                    cents,
                    "the same number for another amount"
                );
                let said = self.refund_to_sign(&id, n);
                let one = self.all.get_mut(&id).unwrap().back.get_mut(n).unwrap();
                if one.2 == "sending" {
                    self.slow = self.slow.map(|left| left.saturating_sub(1));
                    if self.slow == Some(0) {
                        one.2 = "arrived";
                    }
                }
                (200, said)
            }
            "/refund-signed" => {
                assert!(text(ask, "signature").starts_with("0x"));
                let refund = text(ask, "refund");
                let state = if self.slow.is_some() {
                    "sending"
                } else {
                    "arrived"
                };
                let mut all = self.all.values_mut().flat_map(|one| &mut one.back);
                all.find(|one| one.0 == refund).unwrap().2 = state;
                (200, Json::obj([("state", Json::str(state))]))
            }
            _ => no(404, "nothing"),
        }
    }
}
impl Fetch for Wallet {
    fn fetch(&self, req: &HttpRequest) -> Result<HttpResponse, FetchError> {
        let (_, what) = req.url.split_once("/s2s/v1/spends").unwrap();
        let mut book = self.0.lock().unwrap();
        let (status, body) = book.answer(what, &json::parse(req.body.as_ref().unwrap()).unwrap());
        let lost = matches!(book.lose, Some((one, n)) if one == what && n > 0);
        if let (true, Some((_, n))) = (lost, &mut book.lose) {
            *n -= 1;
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
impl Wallet {
    fn is(&self, id: &str, state: &'static str) {
        self.0.lock().unwrap().all.get_mut(id).unwrap().state = state;
    }
    fn state(&self, id: &str) -> &'static str {
        self.0.lock().unwrap().all.get(id).unwrap().state
    }
    fn lose(&self, what: &'static str, times: u32) {
        self.0.lock().unwrap().lose = Some((what, times));
    }
    /// Cents that this payment has taken out of the wallet for good.
    fn gone(&self, id: &str) -> i64 {
        let book = self.0.lock().unwrap();
        let waits = book.all.get(id).unwrap();
        match waits.state {
            "held" | "paid" => waits.amount() - waits.gone_back(),
            _ => 0,
        }
    }
}

/// The guest has no account at the bank that holds Spending. The shop has one.
fn start(bank: &PretendBank) -> Option<(Kit, Wallet)> {
    start_where(bank, false)
}
/// `at_home`: everybody's dollars lie in their own wallet, also of somebody who has an account at that bank.
fn start_where(bank: &PretendBank, at_home: bool) -> Option<(Kit, Wallet)> {
    let opts = Opts {
        lasts: true,
        partner: Some(partner_of(&[OTHER])),
        ..Opts::default()
    };
    let mut k = with_settings(opts, bank.settings())?;
    let wallet = Wallet::default();
    let signer = CallSigner::new("svc-bank", "svc-personal-pay", &"x".repeat(40), None);
    let mut wiring = Wiring::none();
    wiring.spends = Some(Spends::new(
        "http://wallets",
        signer,
        Box::new(wallet.clone()),
    ));
    // They don't trade here, so a part of what they pay is ours.
    wiring.pay_yourself = pay_yourself::Wiring {
        realised: Some(Box::new(Trades::say(false))),
        to_wallet: false,
    };
    wiring.own_moves.at_home = at_home;
    let wired = identity(&k, false);
    k.door = k.door.with_transfers(wired).with_automations(wiring);
    Some((k, wallet))
}
struct Bill {
    sale: String,
    code: String,
    minor: String,
    payee: String,
    debit: String,
    back: Option<String>,
}
fn reads(k: &Kit, code: &str, sale: &str, minor: &str) -> Bill {
    let payee = text(&scan(k, HOLDER, code), "payee");
    let fields = [("payee", &*payee), ("minor", minor), ("shopCode", code)];
    let said = ask(k, HOLDER, "bankPay.quote", &fields).ok();
    let preview = said.get("preview").unwrap();
    assert!(text(preview, "wallet").starts_with("0x"));
    Bill {
        sale: sale.to_owned(),
        code: code.to_owned(),
        minor: minor.to_owned(),
        payee,
        debit: text(&said, "debit"),
        back: preview.get("back").map(|one| text(one, "cents")),
    }
}
fn bill(k: &Kit, minor: &str) -> Bill {
    let sale = uuid();
    let code = text(&till(k, OTHER, &sale, minor).ok(), "code");
    reads(k, &code, &sale, minor)
}
fn presses(k: &Kit, user: &str, id: &str, bill: &Bill) -> Answer {
    let mut fields = vec![
        ("id", id),
        ("payee", &*bill.payee),
        ("minor", &*bill.minor),
        ("currency", "IDR"),
        ("debit", &*bill.debit),
        ("fee", "0"),
        ("cadence", "once"),
        ("times", "1"),
        ("source", "new"),
        ("firstMs", "now"),
        ("shopCode", &*bill.code),
        ("from", "wallet"),
    ];
    if let Some(back) = &bill.back {
        fields.push(("back", back));
    }
    ask(k, user, "bankPay.schedule", &fields)
}
/// They press, their wallet signs, and the app asks how it stands.
fn pays(k: &Kit, wallet: &Wallet, id: &str, bill: &Bill) -> Json {
    assert_eq!(text(&presses(k, HOLDER, id, bill).ok(), "stage"), "waiting");
    wallet.is(id, "held");
    presses(k, HOLDER, id, bill).ok()
}
fn order(k: &Kit, id: &str) -> Json {
    let Json::Array(all) = call(k, HOLDER, CUSTOMER, "bankPay.orders", &Json::Null).ok() else {
        return Json::Null;
    };
    all.iter()
        .find(|one| text(one, "plan") == id)
        .unwrap()
        .clone()
}
fn is_paid(k: &Kit, sale: &str) -> bool {
    let all = sales(k, OTHER).1;
    let one = all.iter().find(|one| text(one, "id") == sale).unwrap();
    one.get("arrivedMs").is_some_and(|at| *at != Json::Null)
}
/// Whether the till says that somebody is paying it right now.
fn is_paying(k: &Kit, sale: &str) -> bool {
    let all = sales(k, OTHER).1;
    let one = all.iter().find(|one| text(one, "id") == sale).unwrap();
    one.get("paying") == Some(&Json::Bool(true))
}
/// What the partner has left, as it says itself.
fn rupiah(k: &Kit) -> String {
    tick(k);
    let rail = call(k, HOLDER, &["admin:read"], "ops.shopRail", &Json::Null).ok();
    text(&rail, "balance")
}
fn gives_back(k: &Kit, bill: &Bill, id: &str, minor: &str) -> Json {
    let back = [("id", id), ("sale", &*bill.sale), ("minor", minor)];
    ask(k, OTHER, "bankPay.tillRefund", &back).ok()
}

#[test]
fn a_new_guest_without_spending_pays_once_and_gets_back_to_the_cent() {
    let bank = PretendBank::start();
    let Some((k, wallet)) = start(&bank) else {
        return;
    };
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    offer(&k, OTHER, true, "500000", ALL_DAY).ok();
    let first = bill(&k, "300000");
    assert_eq!(first.back.as_deref(), Some("81"));
    let id = uuid();

    // The yes alone moves nothing, and pressed again it is the same payment.
    for _ in 0..2 {
        let said = presses(&k, HOLDER, &id, &first).ok();
        assert_eq!(text(&said, "stage"), "waiting");
        assert_eq!(said.get("fromWallet"), Some(&Json::Bool(true)));
    }
    assert_eq!(wallet.0.lock().unwrap().offers, 1);
    assert!(!is_paid(&k, &first.sale));
    // Nobody else goes on with it, and nobody changes it.
    assert_ne!(presses(&k, OTHER, &id, &first).0, 200);
    let other = Bill {
        minor: "300001".into(),
        ..reads(&k, &first.code, &first.sale, "300000")
    };
    assert_ne!(presses(&k, HOLDER, &id, &other).0, 200);
    assert_eq!(rupiah(&k), "50000000");

    wallet.is(&id, "held");
    for _ in 0..2 {
        assert_eq!(
            text(&presses(&k, HOLDER, &id, &first).ok(), "stage"),
            "arrived"
        );
    }
    assert!(is_paid(&k, &first.sale));
    assert_eq!((wallet.gone(&id), &*rupiah(&k)), (1652, "49700000"));
    // What was offered is what they read: our part of it stands beside it.
    let offered = wallet.0.lock().unwrap().all.get(&id).unwrap().offer.clone();
    assert_eq!(
        ["amount", "title", "payee", "way"].map(|name| text(&offered, name)),
        ["16.52", "Rp 300,000", "Kopi Satu", "shop"]
    );
    assert_eq!(
        cents(&text(&offered, "ours")).to_string(),
        text(&order(&k, &id), "ours")
    );

    // A third goes back, once.
    let back = uuid();
    for _ in 0..2 {
        assert_eq!(
            text(&gives_back(&k, &first, &back, "100000"), "state"),
            "done"
        );
    }
    assert_eq!(wallet.gone(&id), 1102);
    // After seven days the shop gives its tenth, and half of it comes into the wallet.
    days_later(&k, 8);
    for _ in 0..3 {
        tick(&k);
    }
    assert_eq!(wallet.gone(&id), 1048);
    let mine = order(&k, &id);
    assert_eq!(text(mine.get("newGuest").unwrap(), "state"), "came");
    assert_eq!(rupiah(&k), "49820000");
    // The bank that holds Spending never heard of any of it.
    assert_eq!(count(&k, "SELECT count(*) FROM bank.dated_bills"), 0);
    assert_eq!(
        count(
            &k,
            "SELECT count(*) FROM bank.shop_booked WHERE asset='USDC'"
        ),
        0
    );
    // A sale given back in three parts leaves nothing behind, not even the cent of a rounding.
    let second = bill(&k, "300000");
    let id = uuid();
    presses(&k, HOLDER, &id, &second).ok();
    wallet.is(&id, "held");
    assert_eq!(
        text(&presses(&k, HOLDER, &id, &second).ok(), "stage"),
        "arrived"
    );
    assert!(is_paid(&k, &second.sale));
    for _ in 0..3 {
        assert_eq!(
            text(&gives_back(&k, &second, &uuid(), "100000"), "state"),
            "done"
        );
    }
    assert_eq!(wallet.gone(&id), 0);
}

#[test]
fn a_partner_that_says_nothing_leaves_it_open_and_the_shop_unpaid() {
    let bank = PretendBank::start();
    let Some((k, wallet)) = start(&bank) else {
        return;
    };
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    let one = bill(&k, "45000");
    let id = uuid();
    assert!(!is_paying(&k, &one.sale));
    presses(&k, HOLDER, &id, &one).ok();
    wallet.is(&id, "held");
    bank.rehearse(&["silent", "600"]);
    let said = presses(&k, HOLDER, &id, &one).ok();
    assert_eq!(text(&said, "stage"), "submitting");
    assert_eq!(wallet.state(&id), "held");
    // The till hears that somebody is at it, and never that it is paid.
    assert!(is_paying(&k, &one.sale) && !is_paid(&k, &one.sale));
    // After twenty seconds they may pay another way.
    k.db.client()
        .execute("UPDATE bank.bank_orders SET due_ms=due_ms-21000", &[])
        .unwrap();
    assert_eq!(order(&k, &id).get("inDoubt"), Some(&Json::Bool(true)));
    // It answers again when the two minutes are over: it hasn't paid, so it never will.
    k.db.client()
        .execute("UPDATE bank.bank_orders SET due_ms=due_ms-120000", &[])
        .unwrap();
    bank.rehearse(&["over"]);
    tick(&k);
    assert_eq!(text(&order(&k, &id), "stage"), "returned");
    assert_eq!((wallet.gone(&id), &*rupiah(&k)), (0, "50000000"));
    assert!(!is_paying(&k, &one.sale) && !is_paid(&k, &one.sale));
    // The same bill can be paid again, under another number.
    let again = reads(&k, &one.code, &one.sale, "45000");
    let second = uuid();
    assert_eq!(
        text(&pays(&k, &wallet, &second, &again), "stage"),
        "arrived"
    );
    assert!(is_paid(&k, &one.sale));
    assert_eq!(rupiah(&k), "49955000");
}

#[test]
fn every_answer_that_gets_lost_is_asked_for_again_and_pays_once() {
    let bank = PretendBank::start();
    let Some((k, wallet)) = start(&bank) else {
        return;
    };
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    for (n, lost) in ["", "/seen", "/said"].into_iter().enumerate() {
        let one = bill(&k, "45000");
        let id = uuid();
        if lost.is_empty() {
            wallet.lose(lost, 1);
        }
        presses(&k, HOLDER, &id, &one).ok();
        presses(&k, HOLDER, &id, &one).ok();
        wallet.is(&id, "held");
        wallet.lose(lost, 1);
        bank.rehearse(&["lose", "submit", "1"]);
        for _ in 0..4 {
            presses(&k, HOLDER, &id, &one).ok();
        }
        assert_eq!(text(&order(&k, &id), "stage"), "arrived", "{lost}");
        let left = 50_000_000 - 45_000 * (i64::try_from(n).unwrap() + 1);
        assert_eq!(rupiah(&k), left.to_string(), "{lost}");
    }
    assert_eq!(count(&k, "SELECT count(*) FROM bank.bank_orders"), 3);
}

#[test]
fn a_shop_that_cant_be_paid_and_a_yes_that_was_never_signed_cost_nothing() {
    let bank = PretendBank::start();
    let Some((k, wallet)) = start(&bank) else {
        return;
    };
    let closed = reads(&k, &code_of(&k, "Toko Empat"), "", "25000");
    let id = uuid();
    assert_eq!(text(&pays(&k, &wallet, &id, &closed), "stage"), "returned");
    assert_eq!(wallet.state(&id), "returned");

    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    let one = bill(&k, "45000");
    let id = uuid();
    presses(&k, HOLDER, &id, &one).ok();
    // While it may still be signed, the same bill isn't paid a second time.
    wallet.is(&id, "missed");
    tick(&k);
    assert_eq!(text(&order(&k, &id), "stage"), "cancelled");
    // Signed too late, or by somebody whose money is frozen by now: the partner isn't asked, and it comes back.
    let again = reads(&k, &one.code, &one.sale, "45000");
    let late = uuid();
    presses(&k, HOLDER, &late, &again).ok();
    k.db.client()
        .execute("UPDATE bank.bank_orders SET due_ms=due_ms-121000", &[])
        .unwrap();
    wallet.is(&late, "held");
    tick(&k);
    assert_eq!(text(&order(&k, &late), "stage"), "returned");
    assert_eq!((wallet.gone(&late), &*rupiah(&k)), (0, "50000000"));
    assert!(!is_paid(&k, &one.sale));
}

// Catches: a bill that nobody can pay any more, because somebody held the button and their wallet never opened or said no.
#[test]
fn a_bill_is_free_again_when_the_wallet_says_no_or_never_looks() {
    let bank = PretendBank::start();
    let Some((k, wallet)) = start(&bank) else {
        return;
    };
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    offer(&k, OTHER, true, "500000", ALL_DAY).ok();
    let one = bill(&k, "45000");
    let stops = |id: &str| ask(&k, HOLDER, "bankPay.cancel", &[("id", id)]);
    let again = || reads(&k, &one.code, &one.sale, "45000");
    // Their wallet said no, and they hold again. So two more times.
    for _ in 0..2 {
        let id = uuid();
        presses(&k, HOLDER, &id, &again()).ok();
        // Somebody else's word changes nothing.
        let _theirs = ask(&k, OTHER, "bankPay.cancel", &[("id", &id)]);
        assert_eq!(text(&order(&k, &id), "stage"), "waiting");
        for _ in 0..2 {
            stops(&id).ok();
        }
        assert_eq!(text(&order(&k, &id), "stage"), "cancelled");
        assert_eq!(
            text(&presses(&k, HOLDER, &id, &one).ok(), "stage"),
            "cancelled"
        );
    }
    // The offer itself got lost, and nobody ever looked: it ends by itself after two minutes.
    let lost = uuid();
    wallet.lose("", 1);
    presses(&k, HOLDER, &lost, &again()).ok();
    k.db.client()
        .execute(
            "UPDATE bank.bank_orders SET due_ms=due_ms-121000,retry_ms=0 WHERE plan=$1::text::uuid",
            &[&lost],
        )
        .unwrap();
    tick(&k);
    assert_eq!(text(&order(&k, &lost), "stage"), "cancelled");
    // One that is signed can't be called off, and is paid.
    let id = uuid();
    presses(&k, HOLDER, &id, &again()).ok();
    wallet.is(&id, "sending");
    assert_ne!(stops(&id).0, 200);
    wallet.is(&id, "held");
    assert_eq!(
        text(&presses(&k, HOLDER, &id, &one).ok(), "stage"),
        "arrived"
    );
    assert!(is_paid(&k, &one.sale));
    assert_ne!(stops(&id).0, 200);
}

#[test]
fn a_freeze_stops_it_before_the_partner_is_asked() {
    let bank = PretendBank::start();
    let Some((mut k, wallet)) = start(&bank) else {
        return;
    };
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    let one = bill(&k, "45000");
    let id = uuid();
    presses(&k, HOLDER, &id, &one).ok();
    wallet.is(&id, "held");
    let frozen = identity(&k, true);
    k.door = k.door.with_transfers(frozen);
    tick(&k);
    assert_eq!(text(&order(&k, &id), "stage"), "returned");
    assert_eq!((wallet.gone(&id), &*rupiah(&k)), (0, "50000000"));
    assert_ne!(presses(&k, HOLDER, &uuid(), &one).0, 200);
}

#[test]
fn whoever_paid_another_way_gets_this_one_back_once() {
    let bank = PretendBank::start();
    let Some((k, wallet)) = start(&bank) else {
        return;
    };
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    let one = bill(&k, "45000");
    let id = uuid();
    presses(&k, HOLDER, &id, &one).ok();
    wallet.is(&id, "held");
    // The partner has paid, and nobody hears of it in time.
    bank.rehearse(&["lose", "submit", "1"]);
    bank.rehearse(&["lose", "lookup", "1"]);
    bank.rehearse(&["silent", "600"]);
    presses(&k, HOLDER, &id, &one).ok();
    bank.rehearse(&["over"]);
    bank.rehearse(&["lose", "submit", "1"]);
    k.door.run_bank_orders().unwrap();
    k.db.client()
        .execute("UPDATE bank.bank_orders SET due_ms=due_ms-21000", &[])
        .unwrap();
    let told = ask(&k, HOLDER, "bankPay.shopElsewhere", &[("id", &id)]).ok();
    assert_eq!(told.get("elsewhere"), Some(&Json::Bool(true)));
    for _ in 0..3 {
        tick(&k);
    }
    assert_eq!(wallet.gone(&id), 0);
    let waits = wallet.0.lock().unwrap();
    assert!(waits.all.get(&id).unwrap().back.len() <= 1);
}

fn paid_45000(k: &Kit, wallet: &Wallet) -> (String, Bill) {
    joins(k, OTHER, "Kopi Satu", "Ubud").ok();
    let (id, one) = (uuid(), bill(k, "45000"));
    assert_eq!(text(&pays(k, wallet, &id, &one), "stage"), "arrived");
    assert!(is_paid(k, &one.sale));
    (id, one)
}
fn asks_again(k: &Kit) {
    k.db.client()
        .execute("UPDATE bank.shop_refunds SET retry_ms=0", &[])
        .unwrap();
    // One that still waits for the one before it says so, and is asked about again.
    let _one_waits = k.door.run_bank_orders();
}

/// Catches: dollars that go back twice, because the first time took longer than anybody waited and the next try went out under another number.
#[test]
fn a_refund_that_takes_long_never_gets_a_second_number() {
    let bank = PretendBank::start();
    let Some((k, wallet)) = start(&bank) else {
        return;
    };
    let (id, one) = paid_45000(&k, &wallet);
    let whole = wallet.gone(&id);
    // It arrives at the very moment in which the service stops waiting for it.
    wallet.0.lock().unwrap().slow = Some(7);
    gives_back(&k, &one, &uuid(), "15000");
    for _ in 0..3 {
        asks_again(&k);
    }
    let sent = wallet.0.lock().unwrap().all.get(&id).unwrap().back.clone();
    assert_eq!(sent.len(), 1, "one refund, sent once: {sent:?}");
    assert_eq!(wallet.gone(&id), whole - whole / 3);
}

/// Catches: dollars written down as back in the wallet by a block that the network then takes away, and nobody ever looking again.
#[test]
fn a_refund_is_looked_at_until_no_block_can_take_it_away() {
    let bank = PretendBank::start();
    let Some((k, wallet)) = start(&bank) else {
        return;
    };
    let (id, one) = paid_45000(&k, &wallet);
    wallet.0.lock().unwrap().unsure = true;
    let part = uuid();
    assert_eq!(text(&gives_back(&k, &one, &part, "15000"), "state"), "done");
    let gone = wallet.gone(&id);
    asks_again(&k);
    let sent = || wallet.0.lock().unwrap().all.get(&id).unwrap().back.clone();
    assert_eq!(sent().len(), 1, "one that is there isn't made again");

    // Its block is gone, and its hour is over.
    wallet
        .0
        .lock()
        .unwrap()
        .all
        .get_mut(&id)
        .unwrap()
        .back
        .first_mut()
        .unwrap()
        .2 = "missed";
    assert_ne!(wallet.gone(&id), gone);
    std::thread::sleep(std::time::Duration::from_millis(2100));
    asks_again(&k);
    assert_eq!(wallet.gone(&id), gone);
    wallet.0.lock().unwrap().unsure = false;
    for _ in 0..2 {
        asks_again(&k);
    }
    assert_eq!((sent().len(), wallet.gone(&id)), (2, gone));
    let open = "SELECT count(*) FROM bank.shop_refunds WHERE sure_ms IS NULL";
    assert_eq!(count(&k, open), 0);
}

/// Catches: "given back" on the shop's side while the guest has nothing yet, and a guest who reads nothing of what is on its way.
#[test]
fn nobody_reads_given_back_before_the_dollars_are_in_the_wallet() {
    let bank = PretendBank::start();
    let Some((k, wallet)) = start(&bank) else {
        return;
    };
    let (id, one) = paid_45000(&k, &wallet);
    let whole = text(&order(&k, &id), "debit").parse::<i64>().unwrap();
    wallet.0.lock().unwrap().slow = Some(u32::MAX);
    let parts = [uuid(), uuid()];
    for (part, minor) in parts.iter().zip(["15000", "30000"]) {
        let said = gives_back(&k, &one, part, minor);
        assert_eq!(
            text(&said, "state"),
            "checking",
            "the partner has its rupiah"
        );
        assert!(text(&said, "onWayMs").parse::<i64>().unwrap() > 0);
    }
    let of_sale = || sales(&k, OTHER).1.first().unwrap().clone();
    assert_eq!(text(&of_sale(), "refunded"), "0");
    let mine = order(&k, &id);
    assert_eq!(mine.get("backCents"), None);
    let going = mine.get("backOnWay").unwrap();
    assert_eq!(text(going, "cents"), whole.to_string());
    assert!(text(going, "sinceMs").parse::<i64>().unwrap() > 0);

    // The first is there, and then the second can go.
    wallet.0.lock().unwrap().slow = Some(1);
    for _ in 0..3 {
        asks_again(&k);
    }
    let (sale, mine) = (of_sale(), order(&k, &id));
    assert_eq!(text(&sale, "refunded"), "45000");
    let Some(Json::Array(all)) = sale.get("refunds") else {
        panic!("no refunds")
    };
    for part in all {
        assert_eq!(text(part, "state"), "done");
        assert_eq!(part.get("onWayMs"), None);
    }
    assert_eq!(text(&mine, "backCents"), whole.to_string());
    assert_eq!(mine.get("backOnWay"), None);
    assert_eq!(wallet.gone(&id), 0);
    let sent = wallet.0.lock().unwrap().all.get(&id).unwrap().back.len();
    assert_eq!(sent, 2, "each part once");
}

/// The shop has its rupiah, and the network hasn't written the last step of the guest's dollars down yet.
fn just_paid_45000(k: &Kit, wallet: &Wallet) -> (String, Bill) {
    joins(k, OTHER, "Kopi Satu", "Ubud").ok();
    let (id, one) = (uuid(), bill(k, "45000"));
    presses(k, HOLDER, &id, &one).ok();
    wallet.is(&id, "held");
    wallet.0.lock().unwrap().waits_with_word = true;
    assert_eq!(text(&presses(k, HOLDER, &id, &one).ok(), "stage"), "on_way");
    assert!(is_paid(k, &one.sale));
    (id, one)
}
fn all_again(k: &Kit) {
    k.db.client()
        .execute("UPDATE bank.bank_orders SET retry_ms=0", &[])
        .unwrap();
    asks_again(k);
}

/// Catches: a cashier who typed too much, presses at once and reads that nobody answered, while the sale stands there as paid.
#[test]
fn a_shop_gives_back_in_the_first_seconds_and_the_dollars_follow_once() {
    let bank = PretendBank::start();
    let Some((k, wallet)) = start(&bank) else {
        return;
    };
    let (id, one) = just_paid_45000(&k, &wallet);
    let part = uuid();
    for _ in 0..2 {
        let said = gives_back(&k, &one, &part, "15000");
        assert_eq!(text(&said, "state"), "checking");
        assert!(text(&said, "onWayMs").parse::<i64>().unwrap() > 0);
    }
    // Nothing can leave before the network has it, and they can't get all of it back as paid twice as well.
    let whole = wallet.gone(&id);
    assert!(
        wallet
            .0
            .lock()
            .unwrap()
            .all
            .get(&id)
            .unwrap()
            .back
            .is_empty()
    );
    wallet.is(&id, "paid");
    for _ in 0..3 {
        all_again(&k);
    }
    let said = gives_back(&k, &one, &part, "15000");
    assert_eq!(text(&said, "state"), "done");
    assert_eq!(wallet.gone(&id), whole - whole / 3);
    let sent = wallet.0.lock().unwrap().all.get(&id).unwrap().back.len();
    assert_eq!(sent, 1);
}

/// Catches: a guest whose dollars all came back, because the network never took the shop's word, and who gets a part of them a second time; or a refund that
/// stays on its way for ever.
#[test]
fn a_refund_of_dollars_that_all_came_back_moves_nothing_more() {
    let bank = PretendBank::start();
    let Some((k, wallet)) = start(&bank) else {
        return;
    };
    let (id, one) = just_paid_45000(&k, &wallet);
    let part = uuid();
    assert_eq!(
        text(&gives_back(&k, &one, &part, "15000"), "state"),
        "checking"
    );
    wallet.is(&id, "returned");
    for _ in 0..3 {
        all_again(&k);
    }
    assert_eq!(text(&order(&k, &id), "stage"), "returned");
    assert_eq!(text(&gives_back(&k, &one, &part, "15000"), "state"), "done");
    assert_eq!(wallet.gone(&id), 0);
    assert!(
        wallet
            .0
            .lock()
            .unwrap()
            .all
            .get(&id)
            .unwrap()
            .back
            .is_empty()
    );
    // Nor do the books count that part twice.
    let left =
        "SELECT (abs(sum(guest))+abs(sum(partner))+abs(sum(ours)))::int8 FROM bank.shop_parts";
    assert_eq!(count(&k, left), 0);
}

/// What the shop reads of it at its till.
fn unpaid(k: &Kit, sale: &str) -> Option<String> {
    let all = sales(k, OTHER).1;
    let one = all.iter().find(|one| text(one, "id") == sale).unwrap();
    match one.get("unpaid") {
        Some(Json::String(why)) => Some(why.clone()),
        _ => None,
    }
}
// Catches: a sale that is taken back after it arrived, whose guest never gets their dollars, gets a part of them twice, or reads that the shop was paid.
#[test]
fn a_sale_taken_back_after_it_arrived_brings_the_wallet_what_is_left_once() {
    // Nothing went back before, or a part did; or the partner gave that part back and nobody heard it, or it never heard of it.
    for before in ["nothing", "part", "lose", "deaf"] {
        let bank = PretendBank::start();
        let Some((k, wallet)) = start(&bank) else {
            return;
        };
        let (id, one) = paid_45000(&k, &wallet);
        let whole = wallet.gone(&id);
        let part = uuid();
        if before != "nothing" {
            if before != "part" {
                bank.rehearse(&[before, "refund", "1"]);
            }
            let state = if before == "part" { "done" } else { "checking" };
            assert_eq!(text(&gives_back(&k, &one, &part, "15000"), "state"), state);
        }
        // Somebody here hears it from the partner's statement within the minute, also of one that nobody would have asked about any more.
        k.db.client()
            .execute(
                "UPDATE bank.bank_orders SET retry_ms=9223372036854775807",
                &[],
            )
            .unwrap();
        bank.rehearse(&["back", &id]);
        // Nobody hears the answer to the first try, and the dollars go under the same number again.
        wallet.lose("/refund-signed", 1);
        bank.rehearse(&["clock", "61000"]);
        looked(&k);
        tick(&k);
        for _ in 0..3 {
            all_again(&k);
        }
        let said = order(&k, &id);
        assert_eq!(
            (&*text(&said, "stage"), said.get("reversed")),
            ("returned", Some(&Json::Bool(true))),
            "{before}"
        );
        assert_eq!(wallet.gone(&id), 0, "{before}");
        let back: Vec<i64> = {
            let book = wallet.0.lock().unwrap();
            book.all
                .get(&id)
                .unwrap()
                .back
                .iter()
                .map(|b| b.1)
                .collect()
        };
        let parts = if before == "part" {
            vec![whole / 3, whole - whole / 3]
        } else {
            vec![whole]
        };
        assert_eq!(back, parts, "{before}: each once");
        assert_eq!(unpaid(&k, &one.sale).as_deref(), Some("reversed"));
        let [back, reversed] = match before {
            "part" | "lose" => ["15000", "30000"],
            _ => ["0", "45000"],
        };
        assert_eq!(stands(&k), ["45000", back, reversed, "0", "0"], "{before}");
        let more = [("id", &*uuid()), ("sale", &*one.sale), ("minor", "1000")];
        assert_eq!(
            ask(&k, OTHER, "bankPay.tillRefund", &more).code(),
            "bank.shop_refund_refused"
        );
        looked(&k);
        assert_eq!(differences(&k), Vec::<String>::new(), "{before}");
        assert_eq!(unexplained(&k), [], "{before}");
        assert_eq!(kinds(&k), Vec::<String>::new(), "{before}");
    }
}
/// A practice shop whose sales come back by themselves (`comes-back.mjs`), for somebody who tries this from their wallet through our contract. The partner's
/// statement is enough to hear of it: nobody asks about this payment.
#[test]
fn a_sale_at_the_shop_that_comes_back_brings_the_wallet_exactly_the_rest() {
    let bank = PretendBank::start();
    let Some((k, wallet)) = start(&bank) else {
        return;
    };
    joins(&k, OTHER, "Warung Kembali", "Ubud").ok();
    let (id, one) = (uuid(), bill(&k, "45000"));
    assert_eq!(text(&pays(&k, &wallet, &id, &one), "stage"), "arrived");
    assert!(is_paid(&k, &one.sale));
    let whole = wallet.gone(&id);
    assert_eq!(
        text(&gives_back(&k, &one, &uuid(), "15000"), "state"),
        "done"
    );
    let a_minute_passes = || {
        k.db.client()
            .batch_execute(
                "UPDATE bank.shop_days SET checked_ms=0; UPDATE bank.shop_refunds SET retry_ms=0",
            )
            .unwrap();
        k.door.run_bank_orders().unwrap();
    };
    bank.rehearse(&["clock", "240000"]);
    a_minute_passes();
    assert_eq!(text(&order(&k, &id), "stage"), "arrived");
    assert_eq!(wallet.gone(&id), whole - whole / 3);
    bank.rehearse(&["clock", "61000"]);
    for _ in 0..4 {
        a_minute_passes();
    }
    let back: Vec<i64> = {
        let book = wallet.0.lock().unwrap();
        let spend = book.all.get(&id).unwrap();
        spend.back.iter().map(|b| b.1).collect()
    };
    assert_eq!(back, [whole / 3, whole - whole / 3], "each once");
    assert_eq!(wallet.gone(&id), 0);
    assert_eq!(unpaid(&k, &one.sale).as_deref(), Some("reversed"));
    all_again(&k);
    assert_eq!(text(&order(&k, &id), "stage"), "returned");
    looked(&k);
    assert_eq!(differences(&k), Vec::<String>::new());
}
// Catches: dollars that come back a second time, because a sale that was paid twice is taken back as well.
#[test]
fn a_sale_paid_twice_and_then_taken_back_comes_back_once() {
    let bank = PretendBank::start();
    let Some((k, wallet)) = start(&bank) else {
        return;
    };
    let (id, _) = paid_45000(&k, &wallet);
    k.db.client()
        .execute(
            "UPDATE bank.shop_payments SET late_ms=$1",
            &[&k.door.now().0],
        )
        .unwrap();
    ask(&k, HOLDER, "bankPay.shopElsewhere", &[("id", &id)]).ok();
    assert_eq!(wallet.gone(&id), 0);
    assert_eq!(kinds(&k), ["paid_twice"]);
    bank.rehearse(&["back", &id]);
    for _ in 0..3 {
        all_again(&k);
    }
    assert_eq!(text(&order(&k, &id), "stage"), "returned");
    let sent = wallet.0.lock().unwrap().all.get(&id).unwrap().back.len();
    assert_eq!(sent, 1);
    assert_eq!(kinds(&k), Vec::<String>::new(), "nobody asks the shop");
}

/// Each number runs out after an hour. So many hours go by, and every time it is asked for again.
fn hours_pass(k: &Kit, wallet: &Wallet, id: &str, hours: u32) {
    for _ in 0..hours {
        asks_again(k);
        let mut book = wallet.0.lock().unwrap();
        for one in &mut book.all.get_mut(id).unwrap().back {
            if one.2 != "arrived" {
                one.2 = "missed";
            }
        }
    }
}

/// Catches: a guest who never gets their dollars, because the partner was down for longer than we tried; or who gets them twice once it is back.
#[test]
fn a_partner_that_is_silent_for_thirty_hours_gives_back_once() {
    let bank = PretendBank::start();
    let Some((k, wallet)) = start(&bank) else {
        return;
    };
    let (id, one) = paid_45000(&k, &wallet);
    let whole = wallet.gone(&id);
    // The shop has given its rupiah, and from then on the partner signs nothing.
    bank.rehearse(&["deaf", "dollars", "1"]);
    let part = uuid();
    assert_eq!(
        text(&gives_back(&k, &one, &part, "15000"), "state"),
        "checking"
    );
    bank.rehearse(&["silent", "600"]);
    hours_pass(&k, &wallet, &id, 30);
    assert_eq!(wallet.gone(&id), whole);
    bank.rehearse(&["over"]);
    for _ in 0..3 {
        asks_again(&k);
    }
    assert_eq!(text(&gives_back(&k, &one, &part, "15000"), "state"), "done");
    assert_eq!(wallet.gone(&id), whole - whole / 3);
    let back = wallet.0.lock().unwrap().all.get(&id).unwrap().back.clone();
    assert_eq!(back.iter().filter(|one| one.2 == "arrived").count(), 1);
}

/// Catches: dollars that are stuck for hours while nobody here hears of it, and an alarm that goes on once they are there.
#[test]
fn dollars_that_are_an_hour_on_their_way_ring_until_they_are_there() {
    let bank = PretendBank::start();
    let Some((k, wallet)) = start(&bank) else {
        return;
    };
    let (_, one) = paid_45000(&k, &wallet);
    bank.rehearse(&["deaf", "dollars", "999"]);
    gives_back(&k, &one, &uuid(), "15000");
    asks_again(&k);
    assert!(kinds(&k).is_empty());
    let hour = "UPDATE bank.dollars_back SET since_ms=since_ms-3600001";
    k.db.client().execute(hour, &[]).unwrap();
    for _ in 0..2 {
        asks_again(&k);
    }
    assert_eq!(kinds(&k), ["dollars_late"]);
    bank.rehearse(&["over"]);
    asks_again(&k);
    assert!(kinds(&k).is_empty());
}

/// Catches: a partner without its dollars that rings for ever, or one that is called settled and no longer stands in the day's differences.
#[test]
fn a_partner_that_lacks_its_dollars_rings_until_somebody_settled_it_with_them() {
    let bank = PretendBank::start();
    let Some((k, wallet)) = start(&bank) else {
        return;
    };
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    let one = bill(&k, "45000");
    let id = uuid();
    presses(&k, HOLDER, &id, &one).ok();
    wallet.is(&id, "held");
    // The partner has paid, and by the time we hear it the dollars have gone back.
    bank.rehearse(&["lose", "submit", "1"]);
    presses(&k, HOLDER, &id, &one).ok();
    wallet.is(&id, "returned");
    tick(&k);
    assert_eq!(text(&order(&k, &id), "stage"), "returned");
    assert_eq!(kinds(&k), ["partner_unpaid"]);
    bank.rehearse(&["clock", "86400000"]);
    let days = looked(&k);
    let (named, before) = (differences(&k), books(&k));
    assert!(!days.is_empty());
    // The shop has its rupiah and the partner no dollars for them: the day says so, though the guest's dollars are called returned.
    assert!(
        named.iter().any(|one| one.contains("Rp 45,000")),
        "{named:?}"
    );

    let number = rings(&k)
        .into_iter()
        .find(|one| one.1 == "partner_unpaid")
        .unwrap()
        .0;
    settles(&k, &number);
    for _ in 0..2 {
        looked(&k);
        assert!(!kinds(&k).contains(&"partner_unpaid".to_owned()));
        assert_eq!(
            (differences(&k), books(&k)),
            (named.clone(), before.clone())
        );
    }
    assert_eq!(wallet.gone(&id), 0);
}

/// A bill to an account abroad, with the number of its invoice. `n` is the amount, in the smallest unit there.
fn invoice(k: &Kit, name: &str, account: &str, n: &str) -> Vec<(&'static str, String)> {
    let saved = ask(
        k,
        HOLDER,
        "bankPay.save",
        &[
            ("id", &uuid()),
            ("country", "GB"),
            ("name", name),
            ("account", account),
            ("bank", "000000"),
        ],
    )
    .ok();
    let payee = text(&saved, "id");
    let price = ask(
        k,
        HOLDER,
        "bankPay.quote",
        &[("payee", &payee), ("minor", n)],
    )
    .ok();
    assert!(text(price.get("preview").unwrap(), "wallet").starts_with("0x"));
    vec![
        ("payee", payee),
        ("minor", n.to_owned()),
        ("currency", "GBP".into()),
        ("debit", text(&price, "debit")),
        ("fee", "0".into()),
        ("cadence", "once".into()),
        ("times", "1".into()),
        ("source", "new".into()),
        ("firstMs", "now".into()),
        ("from", "wallet".into()),
        ("reference", "INV-7".into()),
        ("previousInvoice", "first".into()),
        ("invoiceDueDay", "2027-01-15".into()),
    ]
}
fn holds_to(k: &Kit, user: &str, id: &str, bill: &[(&'static str, String)]) -> Answer {
    let mut fields = vec![("id", id)];
    fields.extend(bill.iter().map(|(name, is)| (*name, is.as_str())));
    ask(k, user, "bankPay.schedule", &fields)
}
/// The partner's clock goes on, and the bank asks it again.
fn goes_on(k: &Kit, bank: &PretendBank, ms: &str) {
    bank.rehearse(&["clock", ms]);
    k.db.client()
        .execute("UPDATE bank.bank_orders SET retry_ms=0", &[])
        .unwrap();
    k.door.run_bank_orders().unwrap();
}

// Catches: a bill set aside, or asked for each month, out of a Spending that nothing comes into any more.
#[test]
fn where_dollars_lie_in_the_wallet_a_bill_is_only_paid_from_there() {
    let bank = PretendBank::start();
    for at_home in [false, true] {
        let Some((k, _)) = start_where(&bank, at_home) else {
            return;
        };
        let only = || {
            let home = call(&k, OTHER, CUSTOMER, "bankPay.home", &Json::Null).ok();
            home.get("onlyWallet").cloned()
        };
        assert_eq!(only(), Some(Json::Bool(at_home)));
        // Catches: dollars somebody still has in Spending, and no way left to pay a bill with them (2 Jan 2027, about 250 accounts on the beta).
        let main = AccountRef::main(OTHER, "USDC");
        let pot = AccountRef {
            space_id: Some("bill:rent".to_owned()),
            ..main.clone()
        };
        for account in [main, pot] {
            let lies = |is: &str| {
                k.door
                    .partner()
                    .partner
                    .as_ref()
                    .unwrap()
                    .lock()
                    .book
                    .add(&account, parse_amount(is).unwrap())
                    .unwrap();
            };
            lies("0.01");
            assert_eq!(only(), Some(Json::Bool(false)));
            lies("-0.01");
            assert_eq!(only(), Some(Json::Bool(at_home)));
        }
        // A bill of theirs waits for dollars there.
        k.db.client().execute("INSERT INTO bank.dated_bills(id,user_id,label,amount,due_at,stage,retry_at) VALUES(gen_random_uuid(),$1,'Rent',5,now()+interval '9 days','waiting',now()+interval '9 days')", &[&OTHER]).unwrap();
        assert_eq!(only(), Some(Json::Bool(false)));
    }
}

// Catches: a bill paid before the dollars wait, twice after a lost answer, or called paid while the bank is still sending it.
#[test]
fn a_bill_is_paid_once_from_the_wallet_and_only_its_arrival_is_called_paid() {
    let bank = PretendBank::start();
    let Some((k, wallet)) = start(&bank) else {
        return;
    };
    let home = call(&k, HOLDER, CUSTOMER, "bankPay.home", &Json::Null).ok();
    assert_eq!(home.get("onlyWallet"), Some(&Json::Bool(true)));
    let bill = invoice(&k, "Test Cottage", "00000001", "10000");
    let (id, other) = (uuid(), uuid());
    for _ in 0..2 {
        let said = holds_to(&k, HOLDER, &id, &bill).ok();
        assert_eq!(
            ["stage", "debit", "reference"].map(|name| text(&said, name)),
            ["waiting", "12500", "INV-7"]
        );
    }
    let offered = wallet.0.lock().unwrap().all.get(&id).unwrap().offer.clone();
    assert_eq!(
        ["amount", "ours", "title", "payee", "way"].map(|name| text(&offered, name)),
        ["125.00", "0", "GBP 100.00, INV-7", "Test Cottage", "bill"]
    );
    // Another device with the same invoice, and another person with this payment.
    assert_ne!(holds_to(&k, HOLDER, &other, &bill).0, 200);
    assert_ne!(holds_to(&k, OTHER, &id, &bill).0, 200);
    tick(&k);
    assert_eq!(
        text(&order(&k, &id), "stage"),
        "waiting",
        "nobody signed yet"
    );

    wallet.is(&id, "held");
    bank.rehearse(&["lose", "submit", "1"]);
    for _ in 0..3 {
        goes_on(&k, &bank, "0");
    }
    assert_eq!(
        (wallet.state(&id), text(&order(&k, &id), "stage")),
        ("held", "submitting".into())
    );
    goes_on(&k, &bank, "31000");
    assert_eq!(wallet.state(&id), "paid");
    assert_eq!(text(&order(&k, &id), "stage"), "arrived");
    assert_eq!(wallet.gone(&id), 12_500);
    assert_ne!(
        holds_to(&k, HOLDER, &other, &bill).0,
        200,
        "one invoice is paid once"
    );
    assert_eq!(count(&k, "SELECT count(*) FROM bank.dated_bills"), 0);
}

// Catches: a bill that is gone from its page or looks freshly read while the bank is silent, one that somebody else reads, and dollars that stay away for good.
#[test]
fn a_bill_stays_listed_with_its_last_answer_while_the_bank_is_silent() {
    let bank = PretendBank::start();
    let Some((k, wallet)) = start(&bank) else {
        return;
    };
    let bill = invoice(&k, "Test Cottage", "00000001", "10000");
    let id = uuid();
    holds_to(&k, HOLDER, &id, &bill).ok();
    let home = |user: &str| call(&k, user, CUSTOMER, "bankPay.home", &Json::Null).ok();
    let orders = |home: &Json| match home.get("orders") {
        Some(Json::Array(all)) => all.clone(),
        _ => panic!("no list"),
    };
    // Nobody has asked the bank about it before the dollars wait.
    assert_eq!(orders(&home(HOLDER))[0].get("heardMs"), None);
    wallet.is(&id, "held");
    goes_on(&k, &bank, "0");
    let heard = text(&orders(&home(HOLDER))[0], "heardMs");
    assert!(heard.parse::<i64>().unwrap() > 0);

    bank.rehearse(&["silent", "600"]);
    for _ in 0..2 {
        goes_on(&k, &bank, "0");
    }
    let now = home(HOLDER);
    assert_eq!(now.get("unavailable"), Some(&Json::Bool(true)));
    let all = orders(&now);
    assert_eq!(all.len(), 1);
    assert_eq!(
        ["plan", "debit", "reference", "heardMs"].map(|name| text(&all[0], name)),
        [id.clone(), "12500".into(), "INV-7".into(), heard]
    );
    assert!(["submitting", "on_way"].contains(&text(&all[0], "stage").as_str()));
    assert!(orders(&home(OTHER)).is_empty());
}

// Catches: "it comes back to your wallet" said of dollars that stay away, where the bank is silent until the time in the contract is over.
#[test]
fn a_bill_the_bank_never_took_is_back_once_its_time_is_over() {
    let bank = PretendBank::start();
    let Some((k, wallet)) = start(&bank) else {
        return;
    };
    let bill = invoice(&k, "Test Cottage", "00000001", "10000");
    let id = uuid();
    holds_to(&k, HOLDER, &id, &bill).ok();
    bank.rehearse(&["silent", "600"]);
    wallet.is(&id, "held");
    goes_on(&k, &bank, "0");
    assert_eq!(text(&order(&k, &id), "stage"), "submitting");
    // The contract gives them back by itself. The bank hears of it when it answers again, and never pays it then.
    wallet.is(&id, "returned");
    goes_on(&k, &bank, "0");
    bank.rehearse(&["over"]);
    goes_on(&k, &bank, "0");
    assert_eq!(text(&order(&k, &id), "stage"), "returned");
    assert_eq!(wallet.gone(&id), 0);
}

// Catches: a bill that the other bank refused or sent back, with the dollars gone all the same or back twice.
#[test]
fn a_bill_that_isnt_paid_or_comes_back_ends_in_the_wallet_to_the_cent() {
    let bank = PretendBank::start();
    let Some((k, wallet)) = start(&bank) else {
        return;
    };
    let bill = invoice(&k, "Test Return", "00000002", "1001");
    let id = uuid();
    holds_to(&k, HOLDER, &id, &bill).ok();
    // Nobody signs it: after ten minutes it is over, nothing left, and the same invoice can be paid after all.
    for (ago, stage) in [(590_000_i64, "waiting"), (11_000, "cancelled")] {
        k.db.client()
            .execute(
                "UPDATE bank.bank_orders SET due_ms=due_ms-$2,retry_ms=0 WHERE plan=$1::text::uuid",
                &[&id, &ago],
            )
            .unwrap();
        tick(&k);
        assert_eq!(text(&order(&k, &id), "stage"), stage);
    }
    let mut again = invoice(&k, "Test Return", "00000002", "1001");
    again.retain(|one| one.0 != "previousInvoice");
    again.push(("previousInvoice", id));
    let id = uuid();
    holds_to(&k, HOLDER, &id, &again).ok();
    wallet.is(&id, "held");
    tick(&k);
    goes_on(&k, &bank, "31000");
    assert_eq!(text(&order(&k, &id), "stage"), "arrived");
    assert_eq!(wallet.gone(&id), 1252);
    // Three days later the other bank sends it back.
    goes_on(&k, &bank, "345600000");
    for _ in 0..2 {
        goes_on(&k, &bank, "0");
    }
    assert_eq!(text(&order(&k, &id), "stage"), "returned");
    assert_eq!(wallet.gone(&id), 0);
    assert_eq!(
        wallet
            .0
            .lock()
            .unwrap()
            .all
            .get(&id)
            .unwrap()
            .back
            .iter()
            .filter(|one| one.2 == "arrived")
            .count(),
        1
    );
}

// Catches: a bill that the bank sent back in the last of its 30 days, whose dollars never come back because the partner was silent until they were over.
#[test]
fn a_bill_sent_back_on_its_last_day_comes_back_once_the_partner_answers_again() {
    // It doesn't sign the dollars back, or doesn't even say that the bill came back.
    for deaf in ["dollars", "lookup"] {
        let bank = PretendBank::start();
        let Some((k, wallet)) = start(&bank) else {
            return;
        };
        let id = uuid();
        holds_to(
            &k,
            HOLDER,
            &id,
            &invoice(&k, "Test Return", "00000002", "1001"),
        )
        .ok();
        wallet.is(&id, "held");
        tick(&k);
        goes_on(&k, &bank, "31000");
        assert_eq!(text(&order(&k, &id), "stage"), "arrived");
        let came_back = || {
            let book = wallet.0.lock().unwrap();
            let back = &book.all.get(&id).unwrap().back;
            back.iter().filter(|one| one.2 == "arrived").count()
        };
        let later = |hours: i64| {
            k.db.client()
                .execute(
                    "UPDATE bank.bank_orders SET arrived_ms=arrived_ms-$1*3600000::int8",
                    &[&hours],
                )
                .unwrap();
        };
        later(30 * 24 - 1);
        bank.rehearse(&["deaf", deaf, "999"]);
        goes_on(&k, &bank, "345600000");
        later(2);
        for _ in 0..2 {
            goes_on(&k, &bank, "0");
        }
        assert_eq!(text(&order(&k, &id), "stage"), "arrived", "{deaf}");
        assert_eq!(came_back(), 0, "{deaf}");
        bank.rehearse(&["over"]);
        // By itself, when its time comes: nobody here sets it back in line.
        let waits = count(
            &k,
            "SELECT count(*) FROM bank.bank_orders WHERE retry_ms<9223372036854775807",
        );
        assert_eq!(waits, 1, "{deaf}");
        for _ in 0..3 {
            goes_on(&k, &bank, "0");
        }
        assert_eq!(text(&order(&k, &id), "stage"), "returned", "{deaf}");
        assert_eq!(wallet.gone(&id), 0, "{deaf}");
        assert_eq!(came_back(), 1, "{deaf}");
    }
}

// Catches: bills that were paid long ago stand first in line for ever, and nobody's new payment goes on.
#[test]
fn old_bills_never_hold_up_a_new_one() {
    let bank = PretendBank::start();
    let Some((k, wallet)) = start(&bank) else {
        return;
    };
    let first = uuid();
    let bill = invoice(&k, "Test Cottage", "00000001", "10000");
    holds_to(&k, HOLDER, &first, &bill).ok();
    wallet.is(&first, "held");
    tick(&k);
    goes_on(&k, &bank, "31000");
    assert_eq!(text(&order(&k, &first), "stage"), "arrived");
    let mut next = invoice(&k, "Test Return", "00000002", "1000");
    next.retain(|one| one.0 != "reference");
    next.push(("reference", "INV-8".into()));
    let id = uuid();
    holds_to(&k, HOLDER, &id, &next).ok();
    wallet.is(&id, "held");
    // The first one and 39 more like it, all older than the 30 days a bank can take to send one back.
    k.db.client()
        .batch_execute(&format!(
            "UPDATE bank.bank_orders SET arrived_ms=arrived_ms-31*86400000::int8,retry_ms=0 WHERE plan='{first}';
             UPDATE bank.bank_orders SET retry_ms=1 WHERE plan='{id}';
             CREATE TEMP TABLE old AS SELECT gen_random_uuid() AS id FROM generate_series(1,39);
             INSERT INTO bank.bank_plans(id,user_id,payee,minor,debit,cadence,times,first_ms,source)
               SELECT old.id,user_id,payee,minor,debit,cadence,times,first_ms,source FROM bank.bank_plans p,old WHERE p.id='{first}';
             INSERT INTO bank.bank_orders(id,plan,occurrence,due_ms,retry_ms,wallet,offer,stage,left_ms,arrived_ms)
               SELECT old.id,old.id,0,due_ms,0,true,offer,stage,left_ms,arrived_ms FROM bank.bank_orders o,old WHERE o.plan='{first}';"
        ))
        .unwrap();
    for _ in 0..2 {
        k.door.run_bank_orders().unwrap();
    }
    assert_eq!(text(&order(&k, &id), "stage"), "submitting");
    assert_eq!(
        count(
            &k,
            "SELECT count(*) FROM bank.bank_orders WHERE stage='arrived' AND retry_ms=9223372036854775807"
        ),
        40
    );
}

/// Whether their account may pay, as Identity says it: an INTAFACED pause is told at the door and isn't among their own freezes.
struct Paused(Pauses);
impl SecurityLock for Paused {
    fn pauses(&self, _user: &str, now: i64) -> Result<Pauses, Refusal> {
        Ok(Pauses {
            observed: now,
            ..self.0.clone()
        })
    }
    fn read(&self, _user: &str) -> Result<LockState, Refusal> {
        Err(refuse("bank.posting_frozen", "paused"))
    }
}
fn with_account(mut k: Kit, is: &str) -> Kit {
    // Nobody is paid while payments are stopped for everybody, whoever they are.
    k.posting.freeze(is == "stopped for everybody");
    let now = svc_bank::door::system_now().0;
    let lock = MemoryIdentity::default();
    match is {
        "no answer" => {
            let no = refuse("bank.security_lock_unavailable", "no answer");
            *lock.lock_failure.lock().unwrap() = Some(no);
        }
        "frozen" => lock.set_lock(
            HOLDER,
            LockState {
                self_frozen: true,
                ..LockState::default()
            },
        ),
        // They opened it again two seconds ago.
        "frozen and opened" => {
            let dates = Pauses {
                observed: now,
                periods: vec![(now - 3_000, Some(now - 2_000))],
            };
            lock.pauses.lock().unwrap().insert(HOLDER.into(), dates);
        }
        _ => {}
    }
    let mut wired = identity(&k, false);
    wired.lock = match is {
        "paused" => Box::new(Paused(Pauses::default())),
        _ => Box::new(lock),
    };
    k.door = k.door.with_transfers(wired);
    k
}
/// One payment that is signed, whose account then changes before the partner has answered. `partner`: what becomes of our first request there.
fn changes_after_the_signature(way: &str, partner: &str, is: &str) {
    let bank = PretendBank::start();
    let Some((mut k, wallet)) = start(&bank) else {
        return;
    };
    let (id, case) = (uuid(), format!("{way}, {partner}, {is}"));
    if way == "shop" {
        joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
        let one = bill(&k, "45000");
        presses(&k, HOLDER, &id, &one).ok();
    } else {
        let one = invoice(&k, "Test Cottage", "00000001", "10000");
        holds_to(&k, HOLDER, &id, &one).ok();
    }
    // It was offered five seconds ago.
    k.db.client()
        .execute("UPDATE bank.bank_orders SET due_ms=due_ms-5000", &[])
        .unwrap();
    wallet.is(&id, "held");
    let on = |k: &Kit| {
        for _ in 0..3 {
            goes_on(k, &bank, "31000");
        }
    };
    match partner {
        "has it, and we didn't hear" => {
            bank.rehearse(&["lose", "submit", "1"]);
            tick(&k);
        }
        "never got it" => {
            bank.rehearse(&["deaf", "submit", "1"]);
            tick(&k);
        }
        _ => {}
    }
    let has_it = partner == "has it, and we didn't hear";
    k = with_account(k, is);
    on(&k);
    let debit = wallet.0.lock().unwrap().all.get(&id).unwrap().amount();
    let now = |k: &Kit| {
        (
            wallet.state(&id),
            wallet.gone(&id),
            text(&order(k, &id), "stage"),
        )
    };
    let paid = ("paid", debit, "arrived".to_owned());
    let back = ("returned", 0, "returned".to_owned());
    match is {
        // The partner had paid it before: that is found out, and its dollars are never given back beside it.
        _ if has_it => assert_eq!(now(&k), paid, "{case}"),
        "open" => assert_eq!(now(&k), paid, "{case}"),
        "frozen" | "frozen and opened" => assert_eq!(now(&k), back, "{case}"),
        _ => assert_eq!(now(&k), ("held", debit, "submitting".into()), "{case}"),
    }
    // Later the account is open. What waited is paid, once, and what came back stays back.
    let before = now(&k);
    k = with_account(k, "open");
    on(&k);
    let waited = before.0 == "held";
    assert_eq!(now(&k), if waited { paid } else { before }, "{case}, later");
    assert!(
        wallet
            .0
            .lock()
            .unwrap()
            .all
            .get(&id)
            .unwrap()
            .back
            .is_empty(),
        "{case}: nothing is paid back beside it"
    );
}
const ACCOUNTS: [&str; 6] = [
    "open",
    "paused",
    "no answer",
    "frozen",
    "frozen and opened",
    "stopped for everybody",
];
#[test]
fn nobody_begins_a_payment_while_they_are_stopped_for_everybody() {
    let bank = PretendBank::start();
    let Some((k, wallet)) = start(&bank) else {
        return;
    };
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    let shop = bill(&k, "45000");
    let rent = invoice(&k, "Test Cottage", "00000001", "10000");
    k.posting.freeze(true);
    for refused in [
        presses(&k, HOLDER, &uuid(), &shop),
        holds_to(&k, HOLDER, &uuid(), &rent),
    ] {
        assert_eq!(refused.code(), "bank.posting_frozen");
    }
    assert!(wallet.0.lock().unwrap().all.is_empty());
    k.posting.freeze(false);
    presses(&k, HOLDER, &uuid(), &shop).ok();
}

// Whoever may not pay any more isn't paid for, and while nobody can say it waits. The same for a shop and a bill.
#[test]
fn a_shop_is_only_paid_while_the_account_may_pay() {
    for is in ACCOUNTS {
        changes_after_the_signature("shop", "wasn't asked yet", is);
    }
}
#[test]
fn a_bill_is_only_paid_while_the_account_may_pay() {
    for is in ACCOUNTS {
        changes_after_the_signature("bill", "wasn't asked yet", is);
    }
}
#[test]
fn a_shop_whose_request_got_lost_is_paid_once_or_not_at_all() {
    for is in ACCOUNTS {
        changes_after_the_signature("shop", "never got it", is);
    }
}
#[test]
fn a_bill_whose_request_got_lost_is_paid_once_or_not_at_all() {
    for is in ACCOUNTS {
        changes_after_the_signature("bill", "never got it", is);
    }
}
#[test]
fn what_the_partner_has_paid_is_paid_whatever_the_account_does_then() {
    for way in ["shop", "bill"] {
        for is in [
            "paused",
            "no answer",
            "frozen",
            "frozen and opened",
            "stopped for everybody",
        ] {
            changes_after_the_signature(way, "has it, and we didn't hear", is);
        }
    }
}
