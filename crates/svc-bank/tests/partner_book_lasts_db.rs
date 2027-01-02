//! What the TEST partner holds is still there after its process ends, and nothing is counted twice. Without `TEST_DATABASE_URL` each
//! test skips; with `REQUIRE_POSTGRES=1` it fails.
#![allow(
    clippy::unwrap_used,
    clippy::panic,
    clippy::cast_possible_wrap,
    clippy::indexing_slicing,
    clippy::arithmetic_side_effects,
    reason = "a test"
)]

use crate::support;

use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::pg::Pool;
use service_kit::time::Instant;
use support::TestDb;
use svc_bank::db::Store;
use svc_bank::partner::custody::{Custody, Freeze, FreezeReading};
use svc_bank::partner::desks::Purchase;
use svc_bank::partner::journal::{Entry, Journal, Postgres, SinceBlock, Unwritten};
use svc_bank::partner::pay_in::Since;
use svc_bank::partner::{
    AccountRef, CardStep, Funding, MoveRequest, MovesQuery, PaymentRequest, SendOutRequest, SentTo,
    TestPartner, card_holds_account, card_network_account, payouts_account,
};
use svc_bank::transfers::ports::MemoryIdentity;

const T: Instant = Instant(1_700_000_000_000);

fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}
fn bank(db: &TestDb) -> TestPartner {
    TestPartner::new()
        .unwrap()
        .with_journal(Box::new(Postgres(Pool::new(&db.url, 1))))
}
fn fund(p: &TestPartner, user: &str, id: &str, amount: &str) -> Result<(), String> {
    let f = Funding {
        fund_id: id.to_owned(),
        asset_id: "USDC".to_owned(),
        amount: amt(amount),
    };
    p.lock()
        .fund(user, &f, T)
        .map(|_| ())
        .map_err(|e| format!("{e:?}"))
}
fn to_shop(key: &str, amount: &str) -> MoveRequest {
    MoveRequest {
        key: key.to_owned(),
        from: AccountRef::main("ada", "USDC"),
        to: AccountRef::main("shop", "USDC"),
        amount: amt(amount),
        payees: None,
    }
}
fn all() -> MovesQuery {
    MovesQuery {
        limit: 100,
        before: None,
        asset_id: None,
        pay_ins: true,
    }
}

/// Catches: a payment into Spending that no start of the bank finds, because each looks only from its own first block on.
#[test]
fn the_block_a_chain_was_first_looked_at_outlives_the_bank() {
    let Some(db) = TestDb::new_migrated() else {
        return;
    };
    let ask = |chain: u64, genesis: &str, now: u64| {
        SinceBlock(Pool::new(&db.url, 1))
            .first(chain, genesis, now)
            .unwrap()
    };
    assert_eq!(ask(84532, "0x01", 3_000_000_000), 3_000_000_000);
    assert_eq!(ask(84532, "0x01", 3_000_000_900), 3_000_000_000);
    // It started anew: nobody has looked at any of it yet. The old one keeps its own block.
    assert_eq!(ask(84532, "0x02", 40), 0);
    assert_eq!(ask(84532, "0x02", 90), 0);
    // Put back from an older copy, it is shorter than the kept block. From then on that is where the bank began.
    assert_eq!(ask(84532, "0x01", 90), 90);
    assert_eq!(ask(84532, "0x01", 500), 90);
    assert_eq!(ask(31337, "0x03", 7), 7);
}

#[test]
fn every_kind_of_money_is_there_after_a_restart_and_a_repeat_changes_nothing() {
    let Some(db) = TestDb::new_migrated() else {
        return;
    };
    let main = AccountRef::main("ada", "USDC");
    let space = AccountRef {
        space_id: Some("rent".to_owned()),
        ..main.clone()
    };
    let everything = |p: &TestPartner| {
        let mut s = p.lock();
        s.fund(
            "ada",
            &Funding {
                fund_id: "f".into(),
                asset_id: "USDC".into(),
                amount: amt("500.123456789012345678"),
            },
            T,
        )
        .unwrap();
        let mut sw = s.board.get("ada");
        "test".clone_into(&mut sw.bank_rail);
        s.board.set("ada", sw);
        s.receive(&main, "bank.pay-in:usdc:1:0xaa:0", amt("7"), T)
            .unwrap();
        s.move_raw(
            &MoveRequest {
                key: "space".into(),
                from: main.clone(),
                to: space.clone(),
                amount: amt("50"),
                payees: None,
            },
            T,
        )
        .unwrap();
        s.send_out(
            &SendOutRequest {
                key: "out".into(),
                from: main.clone(),
                amount: amt("20"),
                fee: amt("1"),
                sent_to: SentTo {
                    network_id: "base".into(),
                    address: "0xbb".into(),
                },
            },
            T,
        )
        .unwrap();
        s.card_move("hold", CardStep::Hold, "ada", "USDC", amt("30"), T)
            .unwrap();
        s.card_move("take", CardStep::Capture, "ada", "USDC", amt("10"), T)
            .unwrap();
        s.open_currency("ada", "EURC", T).unwrap();
        for (key, amount) in [("p1", "40"), ("p2", "15")] {
            s.purchase_credit(
                "ada",
                &Purchase {
                    key: key.into(),
                    asset_id: "USDC".into(),
                    amount: amt(amount),
                    paid_by: "card".into(),
                },
                T,
            )
            .unwrap();
        }
        s.purchase_returned(
            "ada",
            &Purchase {
                key: "p2".into(),
                asset_id: "USDC".into(),
                amount: amt("15"),
                paid_by: "card".into(),
            },
            T,
        )
        .unwrap();
        s.pay(
            &PaymentRequest {
                key: "water".into(),
                from: main.clone(),
                method: "ach".into(),
                recipient: ("Water".into(), "1".into(), "2".into()),
                amount: amt("5"),
            },
            T,
        )
        .unwrap()
    };
    let first = bank(&db);
    let paid = everything(&first);
    let rows = db.count("SELECT count(*) FROM bank.partner_moves");
    assert!(rows > 10);
    let look = |p: &TestPartner| {
        let mut s = p.lock();
        let holds = s.purchase_holds("ada", T).unwrap().unwrap();
        (
            s.record("ada"),
            s.moves("ada", &all()),
            holds.holds,
            s.book.amount(&card_holds_account("USDC")),
            s.book.amount(&card_network_account("USDC")),
            s.book.amount(&payouts_account("USDC")),
            s.card_available("ada", "EURC", T),
        )
    };
    let was = look(&first);
    assert_eq!(
        format_amount(first.lock().book.amount(&main)),
        "441.123456789012345678"
    );
    drop(first);

    let second = bank(&db);
    assert_eq!(look(&second), was);
    // Whose money lies at the partner is known without anybody saying it again.
    assert_eq!(second.switches("ada").custody, "off");
    assert_eq!(everything(&second), paid);
    assert_eq!(look(&second), was);
    assert!(
        fund(&second, "ada", "f", "9")
            .unwrap_err()
            .contains("bank.partner_move_conflict")
    );
    // The next move gets a name of its own.
    let m = second.lock().move_raw(&to_shop("next", "1"), T).unwrap();
    assert!(!was.1.iter().any(|x| x.id == m.id));
    assert_eq!(
        db.count("SELECT count(*) FROM bank.partner_moves"),
        rows + 1
    );
}

#[test]
fn a_book_that_missed_a_row_moves_nothing_until_it_has_read_it() {
    let Some(db) = TestDb::new_migrated() else {
        return;
    };
    let (one, two) = (bank(&db), bank(&db));
    fund(&one, "ada", "f", "100").unwrap();
    assert_eq!(
        two.lock().card_available("ada", "USDC", T),
        Some(amt("100"))
    );
    // Both see 100. The first spends 80 of it, and the second doesn't know.
    one.lock().move_raw(&to_shop("a", "80"), T).unwrap();
    let late = two.lock().move_raw(&to_shop("b", "80"), T).unwrap_err();
    assert!(format!("{late:?}").contains("bank.partner_unavailable"));
    let short = two.lock().move_raw(&to_shop("b", "80"), T).unwrap_err();
    assert!(format!("{short:?}").contains("bank.partner_insufficient_funds"));
    two.lock().move_raw(&to_shop("b", "20"), T).unwrap();
    // The same payment asked of the other one is the one that was made.
    let late = one.lock().move_raw(&to_shop("b", "20"), T).unwrap_err();
    assert!(format!("{late:?}").contains("bank.partner_unavailable"));
    let again = one.lock().move_raw(&to_shop("b", "20"), T).unwrap();
    assert_eq!(
        again.id,
        two.lock().move_raw(&to_shop("b", "20"), T).unwrap().id
    );
    assert_eq!(db.count("SELECT count(*) FROM bank.partner_moves"), 3);
    let third = bank(&db);
    assert_eq!(
        third.lock().card_available("ada", "USDC", T),
        Some(Amount::ZERO)
    );
    assert_eq!(
        third.lock().card_available("shop", "USDC", T),
        Some(amt("100"))
    );
}

#[test]
fn the_rows_only_grow() {
    let Some(db) = TestDb::new_migrated() else {
        return;
    };
    fund(&bank(&db), "ada", "f", "100").unwrap();
    for sql in [
        "UPDATE bank.partner_moves SET amount = 200",
        "DELETE FROM bank.partner_moves",
        "TRUNCATE bank.partner_moves",
    ] {
        let err = db.client().batch_execute(sql).unwrap_err();
        assert!(
            err.as_db_error().unwrap().message().contains("only grows"),
            "{sql}"
        );
    }
}

/// Answers as the database does, except where the script says otherwise.
#[derive(Debug)]
struct Torn {
    real: Postgres,
    script: std::vec::IntoIter<u8>,
}
impl Journal for Torn {
    fn write(&mut self, next: i64, entries: &[Entry]) -> Result<(), Unwritten> {
        match self.script.next() {
            // It was written, and the answer got lost.
            Some(1) => {
                self.real.write(next, entries)?;
                Err(Unwritten::Unsure)
            }
            // The line broke before anything arrived.
            Some(2) => Err(Unwritten::Unsure),
            Some(3) => Err(Unwritten::No),
            _ => self.real.write(next, entries),
        }
    }
    fn from(&mut self, next: i64) -> Result<Vec<Entry>, String> {
        self.real.from(next)
    }
}

/// Payments with repeats, out of order, with lost answers and with the process killed in between: every cent adds up and none leaves twice.
#[test]
fn a_thousand_payments_through_lost_answers_and_restarts_add_up_to_the_cent() {
    let Some(db) = TestDb::new_migrated() else {
        return;
    };
    let mut seed = 20_261_231_u64;
    let mut roll = |n: u64| {
        seed = seed
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (seed >> 33) % n
    };
    fund(&bank(&db), "ada", "f", "1000000").unwrap();
    let asks: Vec<(String, Amount)> = (0..1_000)
        .map(|i| {
            (
                format!("pay-{i}"),
                Amount::from_scaled(i128::from(roll(90_000) + 1) * 10_000_000_000_000_000),
            )
        })
        .collect();
    let mut open: Vec<usize> = (0..asks.len()).collect();
    while !open.is_empty() {
        let script: Vec<u8> = (0..60).map(|_| u8::try_from(roll(12)).unwrap()).collect();
        let p = TestPartner::new().unwrap().with_journal(Box::new(Torn {
            real: Postgres(Pool::new(&db.url, 1)),
            script: script.into_iter(),
        }));
        // Each process lives for sixty questions, some of them repeats of what is long done.
        for _ in 0..60 {
            let repeat = roll(4) == 0;
            let at = usize::try_from(roll(if repeat {
                asks.len()
            } else {
                open.len().max(1)
            } as u64))
            .unwrap();
            let Some(i) = (if repeat {
                Some(at)
            } else {
                open.get(at).copied()
            }) else {
                break;
            };
            let (key, amount) = &asks[i];
            let mut req = to_shop(key, "1");
            req.amount = *amount;
            if p.lock().move_raw(&req, T).is_ok() {
                open.retain(|x| *x != i);
            }
        }
    }
    let sum = asks
        .iter()
        .fold(Amount::ZERO, |a, (_, x)| a.checked_add(*x).unwrap());
    let last = bank(&db);
    assert_eq!(last.lock().card_available("shop", "USDC", T), Some(sum));
    assert_eq!(
        last.lock().card_available("ada", "USDC", T),
        amt("1000000").checked_sub(sum)
    );
    assert_eq!(db.count("SELECT count(*) FROM bank.partner_moves"), 1_001);
    assert_eq!(db.count("SELECT max(seq) FROM bank.partner_moves"), 1_001);
}

struct Running;
impl Freeze for Running {
    fn read(&self) -> Result<FreezeReading, String> {
        Ok(FreezeReading {
            posting_enabled: true,
            cause: None,
        })
    }
}

/// One way out of free Spending, asked until the bank says yes or that the day is full. A copy that was behind is asked again.
fn leaves(custody: &Custody<'_>, way: &str, n: usize) -> bool {
    let main = AccountRef::main("ada", "USDC");
    let pot = |id: String| AccountRef {
        space_id: Some(id),
        ..main.clone()
    };
    let (to, amount) = match way {
        "friend" | "link" => (AccountRef::main(way, "USDC"), "150"),
        "transfer" => (pot(format!("bank-pay:{n}")), "150"),
        "bill" => (pot(format!("bill:{n}")), "1000"),
        _ => (card_holds_account("USDC"), "150"),
    };
    let key = format!("{way}-{n}");
    let until = std::time::Instant::now() + std::time::Duration::from_secs(20);
    let held = custody.bank_for("ada").unwrap();
    while std::time::Instant::now() < until {
        let asked = if way == "card" {
            held.card_move(&key, CardStep::Hold, "ada", "USDC", amt(amount), T)
        } else {
            held.move_(
                &MoveRequest {
                    key: key.clone(),
                    from: main.clone(),
                    to: to.clone(),
                    amount: amt(amount),
                    payees: None,
                },
                T,
            )
            .map(|_| ())
        };
        match asked {
            Ok(()) => return true,
            Err(why) if format!("{why:?}").contains("daily_limit_exceeded") => return false,
            Err(_) => std::thread::sleep(std::time::Duration::from_millis(5)),
        }
    }
    panic!("{key} never got an answer");
}

#[test]
fn many_at_once_on_two_copies_of_the_bank_get_no_more_than_one_day_has() {
    let Some(db) = TestDb::new_migrated() else {
        return;
    };
    let copies = [bank(&db), bank(&db)];
    fund(&copies[0], "ada", "f", "9000").unwrap();
    for p in &copies {
        let mut s = p.lock();
        let mut sw = s.board.get("ada");
        "off".clone_into(&mut sw.custody);
        s.board.set("ada", sw);
    }
    let store = Store::Pool(Pool::new(&db.url, 4));
    let lock = MemoryIdentity::default();
    let custody = copies.each_ref().map(|partner| Custody {
        partner: Some(partner),
        freeze: &Running,
        lock: &lock,
        store: &store,
    });
    let ways = ["friend", "card", "transfer", "link", "bill"];
    let together = std::sync::Barrier::new(ways.len() * 4);
    let went: Vec<(&str, bool)> = std::thread::scope(|s| {
        let asked: Vec<_> = (0..4)
            .flat_map(|n| ways.map(|way| (n, way)))
            .map(|(n, way)| {
                let (custody, together) = (&custody[n % 2], &together);
                s.spawn(move || {
                    together.wait();
                    (way, leaves(custody, way, n))
                })
            })
            .collect();
        asked.into_iter().map(|t| t.join().unwrap()).collect()
    });
    let yes = |bill: bool| {
        went.iter()
            .filter(|(way, ok)| *ok && (*way == "bill") == bill)
            .count()
    };
    assert_eq!(yes(false), 6, "six of $150 fit into $1,000: {went:?}");
    assert_eq!(yes(true), 4, "bills count for themselves: {went:?}");
    assert!(leaves(&custody[1], "bill", 4), "the fifth $1,000");
    assert!(!leaves(&custody[0], "bill", 5), "the sixth is over $5,000");

    // A copy that starts now reads the same sum: 9,000 less 900 and 5,000.
    let fresh = bank(&db);
    assert_eq!(
        fresh.lock().book.amount(&AccountRef::main("ada", "USDC")),
        amt("3100")
    );
}
