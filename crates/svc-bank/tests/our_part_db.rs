#![allow(clippy::unwrap_used, clippy::expect_used, reason = "integration test")]
//! Of every payment at a shop somebody can read who has what, to the cent, and what is ours of it stands in the ledger once. Random sales, refunds in
//! parts, first bills and payments that were made another way, with the pretend partner for real; and then a cent that goes missing.
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{HOLDER, Kit, OTHER, call, count, text, uuid};
use crate::new_guests_db::{ALL_DAY, Bill, ask, bill, days_later, offer, pays};
use crate::shop_days_db::{differences, is_about, looked};
use crate::shop_payments_db::{alarms, has, open_for, tick};
use crate::shop_price_db::{says_trades, with_trades};
use crate::shop_sure_ends_db::waited;
use crate::till_db::{joins, sales};
use service_kit::{json::Json, money::parse_amount};
use std::collections::BTreeMap;

const CENT: i128 = 10_000_000_000_000_000;
const DAY: &str = "86400000";
const KINDS: &str = include_str!("../../../packages/contracts/src/bank-ops-procedures.ts");

/// Numbers that come out the same every time, so a run that fails can be run again.
struct Dice(u64);
impl Dice {
    fn upto(&mut self, n: i64) -> i64 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        i64::try_from((self.0 >> 33) % u64::try_from(n).unwrap()).unwrap()
    }
    fn one_in(&mut self, n: i64) -> bool {
        self.upto(n) == 0
    }
}
fn cents(of: &str) -> i64 {
    i64::try_from(parse_amount(of).unwrap().scaled() / CENT).unwrap()
}
/// What the operators read, added up for each payment: guest, partner, asked, ours, shop, and our rupiah.
fn parts(k: &Kit) -> BTreeMap<String, [i64; 6]> {
    let said = call(k, HOLDER, &["admin:read"], "ops.shopMoney", &Json::Null).ok();
    let rows = match said {
        Json::Array(rows) => rows,
        _ => Vec::new(),
    };
    let mut all = BTreeMap::<String, [i64; 6]>::new();
    for row in rows {
        assert_ne!(row.get("bookedAt"), None);
        // The operators' page refuses the whole table for one kind that its contract doesn't name.
        let what = format!("'{}'", text(&row, "what"));
        assert!(
            KINDS
                .lines()
                .any(|l| l.contains("what: z.enum(") && l.contains(&what)),
            "{what}"
        );
        let said = ["guest", "partner", "asked", "ours"].map(|n| cents(&text(&row, n)));
        let whole = ["shop", "oursRupiah"].map(|n| text(&row, n).parse::<i64>().unwrap());
        // Each line adds up by itself, not only all of them together.
        assert_eq!(said[0], said[1] + said[2] + said[3], "{row:?}");
        let sum = all.entry(text(&row, "payment")).or_default();
        for (to, one) in sum.iter_mut().zip(said.into_iter().chain(whole)) {
            *to += one;
        }
    }
    all
}
/// What nobody can explain, payment by payment.
pub fn unexplained(k: &Kit) -> Vec<(String, i64, i64)> {
    let now = k.door.now().0;
    k.db.client()
        .query(
            "SELECT paid::text,cents,minor FROM bank.shop_unexplained(ARRAY(SELECT id FROM bank.bank_orders),$1) WHERE cents<>0 OR minor<>0",
            &[&now],
        )
        .unwrap()
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get(2)))
        .collect()
}
/// What the ledger has for us: cents at the bank that holds Spending, rupiah at the shops' partner.
fn ledger(k: &Kit) -> (i64, i64) {
    let book = k.ledger.0.lock().unwrap();
    let sum = |asset: &str, unit: i128| {
        let all = book.posts.iter().filter(|p| p.1 == asset);
        i64::try_from(all.map(|p| p.3.scaled()).sum::<i128>() / unit).unwrap()
    };
    (sum("USDC", CENT), sum("IDR", 100 * CENT))
}
struct Paid {
    id: String,
    bill: Bill,
    guest: String,
    ours: i64,
    left: i64,
    back: bool,
    returned: bool,
}
/// Everything that was ever paid, counted a second time from the guests' own accounts, the partner's rupiah and the ledger.
fn adds_up(k: &Kit, guests: &[String], all: &[Paid]) {
    assert_eq!(unexplained(k), []);
    let read = parts(k);
    let sum = |at: usize| read.values().map(|one| one.get(at).unwrap()).sum::<i64>();
    let gone: i64 = guests.iter().map(|g| 4000 - cents(&has(k, g))).sum();
    assert_eq!(sum(0), gone, "what left the guests");
    let rail = call(k, HOLDER, &["admin:read"], "ops.shopRail", &Json::Null).ok();
    let rupiah = 50_000_000 - text(&rail, "balance").parse::<i64>().unwrap();
    assert_eq!(sum(4), rupiah, "what left the partner");
    assert_eq!((sum(3), sum(5)), ledger(k), "what is ours");
    for paid in all {
        let (said, whole) = (
            *read.get(&paid.id).unwrap(),
            paid.bill.minor.parse::<i64>().unwrap(),
        );
        // Our part goes back as the guest's dollars do. Rounded down, so never a cent more than it was, and the last refund takes the last one.
        let ours = if paid.back || paid.left == 0 {
            0
        } else {
            let debit = paid.bill.debit.parse::<i64>().unwrap();
            let returned = debit - count_cents(k, &paid.id, debit);
            paid.ours - paid.ours * returned / debit
        };
        assert_eq!(said[3], ours, "{}", paid.id);
        assert!(said[3] >= 0 && said[3] <= paid.ours && said[4] <= whole);
        if paid.back {
            assert_eq!(said[0], 0, "{} came back to {}", paid.id, paid.guest);
        }
    }
}
/// The cents of a payment that are still gone, without what the shop gave for a new guest.
fn count_cents(k: &Kit, id: &str, debit: i64) -> i64 {
    let back: i64 = k
        .db
        .client()
        .query_one(
            "SELECT COALESCE(sum(cents),0)::int8 FROM bank.shop_refunds WHERE paid=$1::text::uuid AND NOT new_guest AND back_ms IS NOT NULL",
            &[&id],
        )
        .unwrap()
        .get(0);
    debit - back
}
fn ours_of(k: &Kit, id: &str) -> i64 {
    k.db.client()
        .query_one(
            "SELECT s.ours FROM bank.shop_payments s JOIN bank.bank_orders o ON o.plan=s.plan WHERE o.id=$1::text::uuid",
            &[&id],
        )
        .unwrap()
        .get(0)
}
fn order_of(k: &Kit, plan: &str) -> String {
    k.db.client()
        .query_one(
            "SELECT id::text FROM bank.bank_orders WHERE plan=$1::text::uuid",
            &[&plan],
        )
        .unwrap()
        .get(0)
}
fn silent(k: &Kit, on: bool) {
    k.ledger.0.lock().unwrap().silent = on;
}
fn gives_back(k: &Kit, paid: &mut Paid, minor: i64) {
    let (id, minor_text) = (uuid(), minor.to_string());
    let fields = [
        ("id", &*id),
        ("sale", &*paid.bill.sale),
        ("minor", &*minor_text),
    ];
    ask(k, OTHER, "bankPay.tillRefund", &fields).ok();
    paid.left -= minor;
}
/// About one in four. Until then somebody can have had a part of it back, or the shop's tenth, or all of it because they had paid another way.
fn taken_back(k: &Kit, bank: &PretendBank, dice: &mut Dice, all: &mut [Paid]) {
    for paid in all.iter_mut().filter(|p| !p.returned) {
        if dice.one_in(4) {
            bank.rehearse(&["back", &paid.id]);
            (paid.back, paid.returned) = (true, true);
        }
    }
    for _ in 0..2 {
        tick(k);
    }
    for paid in all.iter().filter(|p| p.returned) {
        let said = *parts(k).get(&paid.id).unwrap();
        assert_eq!(said, [0; 6], "{}: nobody has anything of it", paid.id);
    }
}

#[test]
fn whatever_is_sold_given_back_and_given_for_new_guests_adds_up_to_the_cent() {
    let bank = PretendBank::start();
    let guests: Vec<String> = (0..5).map(|_| uuid()).collect();
    let people: Vec<&str> = guests.iter().map(String::as_str).collect();
    let Some(k) = open_for(&bank, &people) else {
        return;
    };
    let (k, _) = says_trades(k, Some(false));
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    offer(&k, OTHER, true, "5000000", ALL_DAY).ok();
    let mut dice = Dice(20_270_101);
    let mut all: Vec<Paid> = Vec::new();
    for round in 0..3 {
        // The ledger books, and nobody hears it: the next round asks again under the same number.
        silent(&k, round == 1);
        let from = all.len();
        for guest in &guests {
            let minor = (5_000 + dice.upto(160_000)).to_string();
            let one = bill(&k, OTHER, guest, &minor);
            let plan = uuid();
            let lost = round > 0 && dice.one_in(3);
            if lost {
                bank.rehearse(&["lose", "submit", "1"]);
            }
            pays(&k, guest, &plan, &one, one.back.as_deref()).ok();
            let id = order_of(&k, &plan);
            if lost {
                waited(&k, &id);
                // The guest says that they paid another way, and has their dollars back.
                ask(&k, guest, "bankPay.shopElsewhere", &[("id", &id)]).ok();
            }
            all.push(Paid {
                ours: ours_of(&k, &id),
                left: minor.parse().unwrap(),
                guest: guest.clone(),
                back: lost,
                returned: false,
                bill: one,
                id,
            });
        }
        // The till reads that they are paid.
        assert!(sales(&k, OTHER).0);
        for paid in all.iter_mut().skip(from) {
            for _ in 0..dice.upto(4) {
                if paid.left > 0 {
                    let part = if dice.one_in(3) {
                        paid.left
                    } else {
                        1 + dice.upto(paid.left)
                    };
                    gives_back(&k, paid, part);
                }
            }
        }
        if round == 1 {
            assert!(k.door.run_bank_orders().is_err());
            silent(&k, false);
        }
        tick(&k);
        adds_up(&k, &guests, &all);
        // The partner takes some of them back, whatever the shop has given back of them by then.
        taken_back(&k, &bank, &mut dice, &mut all);
        adds_up(&k, &guests, &all);
        // A week on, the shop's tenth for its new guests.
        days_later(&k, 8);
        for _ in 0..2 {
            tick(&k);
        }
        adds_up(&k, &guests, &all);
        taken_back(&k, &bank, &mut dice, &mut all);
        adds_up(&k, &guests, &all);
    }
    assert!(
        all.iter().map(|p| p.ours).sum::<i64>() > 50,
        "something was ours"
    );
    assert!(ledger(&k).1 > 0, "and of the first bills");
    assert!(
        count(
            &k,
            "SELECT count(*) FROM bank.shop_parts WHERE what='elsewhere'"
        ) > 0
    );
    assert!(
        count(
            &k,
            "SELECT count(*) FROM bank.shop_parts WHERE what='refund'"
        ) > 9
    );
    for (what, with) in [("returned", "refund"), ("returned_guest", "new_guest")] {
        let both = format!(
            "SELECT count(*) FROM bank.shop_parts x JOIN bank.shop_parts y USING(paid) WHERE x.what='{what}' AND y.what='{with}'"
        );
        assert!(count(&k, &both) > 0, "{what} after {with}");
    }
    // Nothing more is booked, whoever asks.
    let posts = k.ledger.0.lock().unwrap().posts.len();
    tick(&k);
    assert_eq!(k.ledger.0.lock().unwrap().posts.len(), posts);

    // One cent goes missing, each time somewhere else, and it is that payment that gets named.
    let sold = all
        .iter()
        .find(|p| p.ours > 1 && p.left > 0 && !p.back)
        .unwrap();
    let of = format!("'{}'", sold.id);
    let plants = [
        format!("UPDATE bank.shop_booked SET units=units-1 WHERE what='sale' AND ref={of}"),
        format!(
            "UPDATE bank.shop_payments SET ours=ours-1 WHERE plan=(SELECT plan FROM bank.bank_orders WHERE id={of})"
        ),
        format!(
            "UPDATE bank.bank_plans SET debit=debit-1 WHERE id=(SELECT plan FROM bank.bank_orders WHERE id={of})"
        ),
    ];
    for plant in plants {
        let mut c = k.db.client();
        let mut tx = c.transaction().unwrap();
        assert_eq!(tx.execute(&*plant, &[]).unwrap(), 1, "{plant}");
        let named = tx
            .query(
                "SELECT paid::text,abs(cents) FROM bank.shop_unexplained(ARRAY(SELECT id FROM bank.bank_orders),$1) WHERE cents<>0 OR minor<>0",
                &[&k.door.now().0],
            )
            .unwrap();
        let named: Vec<(String, i64)> = named.iter().map(|r| (r.get(0), r.get(1))).collect();
        assert_eq!(named, [(sold.id.clone(), 1)], "{plant}");
        tx.rollback().unwrap();
    }
    assert_eq!(unexplained(&k), []);
}
#[test]
fn a_missing_cent_keeps_the_day_open_and_says_which_payment_it_was() {
    let bank = PretendBank::start();
    let Some((k, _)) = with_trades(&bank, Some(false)) else {
        return;
    };
    joins(&k, OTHER, "Kopi Satu", "Ubud").ok();
    let one = bill(&k, OTHER, HOLDER, "300000");
    let plan = uuid();
    // The ledger is away. The guest pays all the same, and our part waits.
    k.ledger.0.lock().unwrap().down = true;
    pays(&k, HOLDER, &plan, &one, None).ok();
    let id = order_of(&k, &plan);
    let ours = ours_of(&k, &id);
    assert!(ours > 1);
    for _ in 0..2 {
        assert!(k.door.run_bank_orders().is_err());
        assert_eq!(ledger(&k), (0, 0));
    }
    k.ledger.0.lock().unwrap().down = false;
    for _ in 0..2 {
        tick(&k);
        assert_eq!(ledger(&k), (ours, 0));
    }

    // Our own note of what the ledger said has a cent less, and the day is over.
    let set = |by: &str| {
        k.db.client()
            .execute(
                &*format!("UPDATE bank.shop_booked SET units=units{by}"),
                &[],
            )
            .unwrap();
    };
    let day = |k: &Kit| text(looked(k).last().unwrap(), "state");
    set("-1");
    bank.rehearse(&["clock", DAY]);
    for _ in 0..2 {
        assert_eq!(day(&k), "open");
        assert_eq!(differences(&k).len(), 1);
        assert!(is_about(
            &k,
            &id,
            "The payment of Rp 300,000 ($",
            " UTC: what came in, what the shop’s partner has and what is ours don’t add up. $0.01 unexplained."
        ));
    }
    set("+1");
    for _ in 0..2 {
        assert_eq!(day(&k), "closed");
        assert!(differences(&k).is_empty());
    }

    // The ledger itself has a cent less than it told us.
    let told = |k: &Kit| {
        let all = alarms(k);
        let of = all.iter().filter(|a| text(a, "kind") == "our_part");
        of.filter(|a| a.get("endedAt") == Some(&Json::Null)).count()
    };
    assert_eq!(told(&k), 0);
    let was = k.ledger.0.lock().unwrap().posts.first().unwrap().3;
    for (has, alarms) in [(was - parse_amount("0.01").unwrap(), 1), (was, 0)] {
        k.ledger.0.lock().unwrap().posts.first_mut().unwrap().3 = has;
        looked(&k);
        assert_eq!(told(&k), alarms);
    }
}
