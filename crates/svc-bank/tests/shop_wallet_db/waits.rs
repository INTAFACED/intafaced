//! A rent too large to go to somebody new at once, out of their own wallet: its owner is told, has a day to stop it, and signs it once after that.
use super::*;
use svc_bank::transfers::ports::OwnerHears;

/// A rent of GBP 1,200, which is $1,500.
const RENT: &str = "120000";
const DAY: i64 = 86_400_000;

/// Since when its owner could hear of it. `Err`: nobody answers.
type Heard = Result<Option<i64>, String>;
#[derive(Clone, Default)]
struct Notify(Arc<Mutex<Option<Heard>>>);
impl OwnerHears for Notify {
    fn since(&self, _: &str, _: &str) -> Heard {
        self.0.lock().unwrap().clone().expect("asked too early")
    }
    fn gone(&self, _: &str, _: i64, _: i64) -> Result<bool, String> {
        Ok(false)
    }
}
fn with(
    bill: &[(&'static str, String)],
    name: &'static str,
    is: &str,
) -> Vec<(&'static str, String)> {
    let mut bill = bill.to_vec();
    bill.retain(|one| one.0 != name);
    bill.push((name, is.to_owned()));
    bill
}
fn announces(k: &Kit, user: &str, id: &str, bill: &[(&'static str, String)]) -> Answer {
    let mut fields = vec![("id".to_owned(), Json::str(id))];
    fields.extend((bill.iter()).map(|(name, is)| ((*name).to_owned(), Json::str(is))));
    fields.push(("announce".to_owned(), Json::Bool(true)));
    call(k, user, CUSTOMER, "bankPay.schedule", &Json::Object(fields))
}
/// So much time goes by for every bill that waits, and the bank takes its round.
fn later(k: &Kit, ms: i64) {
    k.db.client()
        .execute(
            "UPDATE bank.dated_bills SET set_up_at=set_up_at-$1::bigint*interval '1 millisecond',wait_from=wait_from-$1::bigint*interval '1 millisecond',
               sent_at=sent_at-$1::bigint*interval '1 millisecond',sure_at=sure_at-$1::bigint*interval '1 millisecond',heard_at=heard_at-$1::bigint*interval '1 millisecond'",
            &[&ms],
        )
        .unwrap();
    tick(k);
}
fn may_sign(k: &Kit, id: &str) -> bool {
    let waits = order(k, id);
    waits.get("toSign").unwrap().get("now") == Some(&Json::Bool(true))
}
fn told(k: &Kit) -> Vec<String> {
    let sent = &k.bus.0.lock().unwrap().sent;
    (sent
        .iter()
        .filter(|one| one.0 == "intafaced.bank.new_payee_bill.created"))
    .map(|one| text(one.2.get("payload").unwrap(), "amount"))
    .collect()
}
fn listed(k: &Kit) -> usize {
    let Json::Array(all) = call(k, HOLDER, CUSTOMER, "bankPay.orders", &Json::Null).ok() else {
        return 0;
    };
    all.len()
}

// Catches: a rent that somebody with dollars in their own wallet can never pay, one that leaves without its day, for another sum or account, or twice.
#[test]
fn a_rent_from_the_wallet_waits_its_day_and_is_signed_once() {
    let bank = PretendBank::start();
    let Some((k, wallet)) = start(&bank) else {
        return;
    };
    let rent = invoice(&k, "Test Cottage", "00000001", RENT);
    assert_ne!(
        holds_to(&k, HOLDER, &uuid(), &rent).0,
        200,
        "its owner has no day"
    );
    let small = invoice(&k, "Test Cottage", "00000001", "10000");
    assert_ne!(
        announces(&k, HOLDER, &uuid(), &small).0,
        200,
        "it can go at once"
    );

    let waits = uuid();
    for _ in 0..2 {
        let said = announces(&k, HOLDER, &waits, &rent).ok();
        assert_eq!(
            ["stage", "debit", "reference"].map(|name| text(&said, name)),
            ["waiting", "150000", "INV-7"]
        );
        assert_eq!(said.get("fromWallet"), None, "nothing of it is under way");
    }
    assert_eq!(told(&k), ["1500"]);
    assert_ne!(
        announces(&k, HOLDER, &uuid(), &rent).0,
        200,
        "the same one again"
    );
    assert!(
        wallet.0.lock().unwrap().all.is_empty(),
        "nothing to sign yet"
    );
    // Spending knows nothing of it.
    let home = call(&k, HOLDER, CUSTOMER, "bankPay.home", &Json::Null).ok();
    assert_eq!(home.get("onlyWallet"), Some(&Json::Bool(true)));

    let pays = with(&rent, "waited", &waits);
    later(&k, DAY - 60_000);
    assert!(!may_sign(&k, &waits));
    assert_ne!(holds_to(&k, HOLDER, &uuid(), &pays).0, 200);
    later(&k, 60_001);
    assert!(may_sign(&k, &waits));
    let other = invoice(&k, "Test Return", "00000002", RENT);
    for wrong in [
        with(
            &invoice(&k, "Test Cottage", "00000001", "120001"),
            "waited",
            &waits,
        ),
        with(&other, "waited", &waits),
        with(&pays, "reference", "INV-8"),
        rent.clone(),
    ] {
        assert_ne!(holds_to(&k, HOLDER, &uuid(), &wrong).0, 200);
    }
    assert_ne!(holds_to(&k, OTHER, &uuid(), &pays).0, 200);

    // Two devices press. One is never signed, and frees it for the other.
    let (first, second) = (uuid(), uuid());
    holds_to(&k, HOLDER, &first, &pays).ok();
    holds_to(&k, HOLDER, &first, &pays).ok();
    assert_ne!(holds_to(&k, HOLDER, &second, &pays).0, 200);
    assert_eq!(listed(&k), 1, "the payment stands for it");
    assert_eq!(text(&order(&k, &first), "waited"), waits);
    wallet.is(&first, "missed");
    tick(&k);
    assert!(may_sign(&k, &waits));
    let again = with(&pays, "previousInvoice", &first);
    holds_to(&k, HOLDER, &second, &again).ok();
    wallet.is(&second, "held");
    bank.rehearse(&["lose", "submit", "1"]);
    for _ in 0..3 {
        goes_on(&k, &bank, "0");
    }
    goes_on(&k, &bank, "31000");
    assert_eq!(text(&order(&k, &second), "stage"), "arrived");
    assert_eq!(wallet.gone(&second), 150_000);
    for reference in ["INV-7", "INV-8"] {
        let more = with(
            &with(&again, "previousInvoice", &second),
            "reference",
            reference,
        );
        assert_ne!(holds_to(&k, HOLDER, &uuid(), &more).0, 200, "it was paid");
    }
    assert_eq!(wallet.0.lock().unwrap().all.len(), 2);

    // The next rent goes at once, up to a tenth more.
    later(&k, DAY);
    for (minor, goes) in [("132001", false), ("132000", true)] {
        let next = invoice(&k, "Test Cottage", "00000001", minor);
        let next = with(
            &with(&next, "previousInvoice", &second),
            "reference",
            "INV-9",
        );
        assert_eq!(
            holds_to(&k, HOLDER, &uuid(), &next).0 == 200,
            goes,
            "{minor}"
        );
    }
    assert_eq!(told(&k), ["1500"]);
}

// Catches: a rent that its owner stopped and that is signed all the same, also where somebody has just pressed Pay.
#[test]
fn a_rent_that_its_owner_stopped_is_never_signed() {
    let bank = PretendBank::start();
    for pressed in [false, true] {
        let Some((k, wallet)) = start(&bank) else {
            return;
        };
        let rent = invoice(&k, "Test Cottage", "00000001", RENT);
        let (waits, id) = (uuid(), uuid());
        announces(&k, HOLDER, &waits, &rent).ok();
        later(&k, DAY + 1);
        let pays = with(&rent, "waited", &waits);
        if pressed {
            holds_to(&k, HOLDER, &id, &pays).ok();
        }
        ask(&k, OTHER, "bankPay.cancel", &[("id", &waits)]);
        assert!(pressed || may_sign(&k, &waits), "nobody else stops it");
        for _ in 0..2 {
            ask(&k, HOLDER, "bankPay.cancel", &[("id", &waits)]).ok();
        }
        if pressed {
            assert_eq!(text(&order(&k, &id), "stage"), "cancelled");
            assert_eq!(wallet.state(&id), "missed");
        }
        assert_ne!(holds_to(&k, HOLDER, &uuid(), &pays).0, 200);
        assert_eq!(text(&order(&k, &waits), "stage"), "cancelled");
    }
}

// Catches: a rent that can be signed although its owner couldn't hear of it for a whole day, and one that stays payable for ever.
#[test]
fn a_rent_is_signed_only_after_a_day_in_which_its_owner_could_hear_of_it() {
    let bank = PretendBank::start();
    let Some((mut k, _)) = start(&bank) else {
        return;
    };
    let notify = Notify::default();
    let mut wired = identity(&k, false);
    wired.hears = Some(Box::new(notify.clone()));
    k.door = k.door.with_transfers(wired);
    let rent = invoice(&k, "Test Cottage", "00000001", RENT);
    let waits = uuid();
    let pays = with(&rent, "waited", &waits);
    // The notice can't even go out.
    k.bus.0.lock().unwrap().down = true;
    announces(&k, HOLDER, &waits, &rent).ok();
    k.db.client()
        .execute(
            "UPDATE bank.dated_bills SET set_up_at=set_up_at-interval '25 hours'",
            &[],
        )
        .unwrap();
    k.door.run_bank_orders().unwrap_err();
    assert!(!may_sign(&k, &waits));
    k.bus.0.lock().unwrap().down = false;
    tick(&k);
    assert_eq!(told(&k), ["1500"], "its day begins now");
    later(&k, DAY - 60_000);
    assert!(!may_sign(&k, &waits));
    *notify.0.lock().unwrap() = Some(Err("svc-notify did not answer".into()));
    k.db.client()
        .execute(
            "UPDATE bank.dated_bills SET wait_from=wait_from-interval '1 minute'",
            &[],
        )
        .unwrap();
    k.door.run_bank_orders().unwrap_err();
    assert!(!may_sign(&k, &waits));
    assert_ne!(holds_to(&k, HOLDER, &uuid(), &pays).0, 200);
    *notify.0.lock().unwrap() = Some(Ok(Some(0)));
    tick(&k);
    assert!(may_sign(&k, &waits));
    later(&k, 7 * DAY);
    assert_eq!(listed(&k), 0);
    assert_ne!(holds_to(&k, HOLDER, &uuid(), &pays).0, 200);
}

// Catches: a bill that says it is stopped while a payment of it, pressed in the same moment, can still be signed.
#[test]
fn a_stop_that_waited_for_a_press_sees_its_payment() {
    let bank = PretendBank::start();
    let Some((k, wallet)) = start(&bank) else {
        return;
    };
    let rent = invoice(&k, "Test Cottage", "00000001", RENT);
    let (waits, id) = (uuid(), uuid());
    announces(&k, HOLDER, &waits, &rent).ok();
    later(&k, DAY + 1);
    holds_to(&k, HOLDER, &id, &with(&rent, "waited", &waits)).ok();
    wallet.is(&id, "missed");
    tick(&k);
    assert!(may_sign(&k, &waits));
    // Another press holds the bill, and writes its payment down while the stop waits for it.
    let (mut presses, mut sees) = (k.db.client(), k.db.client());
    let (bill, payment) = (waits.clone(), id.clone());
    let (ready, held) = std::sync::mpsc::channel();
    let press = std::thread::spawn(move || {
        let mut tx = presses.transaction().unwrap();
        tx.execute(
            "UPDATE bank.wallet_bills SET paid_by=paid_by WHERE id=$1::text::uuid",
            &[&bill],
        )
        .unwrap();
        tx.execute(
            "UPDATE bank.bank_orders SET stage='waiting' WHERE id=$1::text::uuid",
            &[&payment],
        )
        .unwrap();
        ready.send(()).unwrap();
        let waiting = "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock')";
        for _ in 0..500 {
            if sees.query_one(waiting, &[]).unwrap().get(0) {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        tx.commit().unwrap();
    });
    held.recv().unwrap();
    ask(&k, HOLDER, "bankPay.cancel", &[("id", &waits)]);
    press.join().unwrap();
    let row = k
        .db
        .client()
        .query_one(
            "SELECT b.stage,o.stage FROM bank.wallet_bills w JOIN bank.dated_bills b ON b.id=w.id JOIN bank.bank_orders o ON o.id=w.paid_by WHERE w.id=$1::text::uuid",
            &[&waits],
        )
        .unwrap();
    let (bill, payment): (String, String) = (row.get(0), row.get(1));
    assert!(
        bill == "announced" || payment == "cancelled",
        "the bill is {bill}, and its payment {payment}"
    );
}

// Catches: a bill that its owner can't find to stop it, because many newer ones were set up and cancelled after it.
#[test]
fn a_bill_that_waits_is_listed_before_every_cancelled_one() {
    let bank = PretendBank::start();
    let Some((k, _)) = start(&bank) else {
        return;
    };
    let rent = invoice(&k, "Test Cottage", "00000001", RENT);
    let waits = uuid();
    announces(&k, HOLDER, &waits, &rent).ok();
    k.db.client()
        .batch_execute(&format!(
            "CREATE TEMP TABLE more AS SELECT gen_random_uuid() AS id,n FROM generate_series(1,120) n;
             INSERT INTO bank.dated_bills(id,user_id,label,amount,due_at,stage,retry_at,bank_routed,payee,set_up_at)
               SELECT m.id,b.user_id,b.label,b.amount,b.due_at,'cancelled',b.retry_at,true,b.payee,b.set_up_at+m.n*interval '1 second'
               FROM bank.dated_bills b CROSS JOIN more m WHERE b.id='{waits}';
             INSERT INTO bank.wallet_bills(id,payee,minor,reference) SELECT m.id,w.payee,w.minor,w.reference
               FROM bank.wallet_bills w CROSS JOIN more m WHERE w.id='{waits}'"
        ))
        .unwrap();
    assert_eq!(text(&order(&k, &waits), "stage"), "waiting");
    assert_ne!(
        announces(&k, HOLDER, &uuid(), &rent).0,
        200,
        "the same one again"
    );
}
