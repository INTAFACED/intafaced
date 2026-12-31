//! A day's free balance and what stood apart come from the owner's book.
#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "integration test"
)]
use crate::card_ops_kit::{CUSTOMER, HOLDER, Kit, OTHER, Opts, call, text, uuid, with_clock};
use service_kit::{
    json::Json,
    money::{Amount, parse_amount},
    time::Instant,
};
use svc_bank::partner::{
    AccountRef, Funding, card_holds_account, card_network_account, desks::Purchase, fees_account,
};
const DAY: i64 = 86_400_000;
fn now() -> Instant {
    Instant(5 * DAY + 31)
}
fn setup() -> Option<Kit> {
    with_clock(Opts::default(), Default::default(), now)
}
fn amt(n: &str) -> Amount {
    parse_amount(n).unwrap()
}
fn read(k: &Kit, user: &str, date: &str) -> Json {
    call(
        k,
        user,
        CUSTOMER,
        "spendingDay",
        &Json::obj([("day", Json::str(date))]),
    )
    .ok()
}
fn lines<'a>(row: &'a Json, key: &str) -> &'a [Json] {
    let Some(Json::Array(v)) = row.get(key) else {
        panic!("no {key}")
    };
    v
}
fn balances(row: &Json) -> [String; 4] {
    ["opening", "closing", "openingAside", "closingAside"].map(|key| text(row, key))
}
#[test]
fn midnight_is_in_one_day_only_and_a_bill_and_card_are_not_spent_twice() {
    let Some(k) = setup() else { return };
    let p = k.money().0;
    let main = AccountRef::main(HOLDER, "USDC");
    let id = uuid();
    let pot = AccountRef {
        space_id: Some(format!("bill:{id}")),
        ..main.clone()
    };
    k.db.client().execute("INSERT INTO bank.dated_bills(id,user_id,label,amount,due_at,stage,retry_at) VALUES($1::text::uuid,$2,'Rent',4.01,now(),'waiting',now())",&[&id,&HOLDER]).unwrap();
    p.lock()
        .fund(
            HOLDER,
            &Funding {
                fund_id: "start".into(),
                asset_id: "USDC".into(),
                amount: amt("20.010001"),
            },
            Instant(DAY - 1),
        )
        .unwrap();
    p.lock()
        .book
        .transfer("hold", &main, &pot, amt("4.01"), Instant(DAY))
        .unwrap();
    let held = card_holds_account("USDC");
    p.lock()
        .book
        .transfer(
            "card.partner.hold:a",
            &main,
            &held,
            amt("2"),
            Instant(DAY + 1),
        )
        .unwrap();
    p.lock()
        .book
        .transfer(
            "card.partner.capture:a",
            &held,
            &card_network_account("USDC"),
            amt("2"),
            Instant(2 * DAY),
        )
        .unwrap();
    p.lock()
        .book
        .transfer(
            "paid",
            &pot,
            &fees_account("USDC"),
            amt("4.01"),
            Instant(2 * DAY + 1),
        )
        .unwrap();
    let before = read(&k, HOLDER, "1970-01-01");
    let held = read(&k, HOLDER, "1970-01-02");
    let paid = read(&k, HOLDER, "1970-01-03");
    assert_eq!(text(&before, "closing"), text(&held, "opening"));
    assert_eq!(balances(&held), ["20.010001", "14.000001", "0", "6.01"]);
    assert_eq!(balances(&paid), ["14.000001", "14.000001", "6.01", "0"]);
    assert_eq!(text(&held, "until"), "1970-01-02T23:59:59.999Z");
    let changes = lines(&held, "changes");
    assert_eq!(changes.len(), 2);
    assert_eq!(text(&changes[0], "name"), "Rent");
    assert_eq!(text(&changes[0], "amount"), "-4.01");
    assert_eq!(text(&changes[1], "kind"), "card_held");
    assert!(lines(&paid, "changes").is_empty());
    let gone = lines(&paid, "fromAside");
    assert_eq!(gone.len(), 2);
    assert_eq!(text(&gone[0], "amount"), "-2");
    assert_eq!(text(&gone[1], "name"), "Rent");
    let empty = read(&k, OTHER, "1970-01-02");
    assert_eq!(balances(&empty), ["0"; 4]);
    assert!(lines(&empty, "changes").is_empty());
    assert_eq!(text(&read(&k, HOLDER, "1970-01-06"), "until"), now().iso());
}
#[test]
fn a_purchase_becomes_free_on_release_and_an_early_return_never_does() {
    let Some(k) = setup() else { return };
    let p = k.money().0;
    for (key, n) in [("kept", "9.11"), ("back", "2")] {
        let buy = Purchase {
            key: key.to_owned(),
            asset_id: "USDC".into(),
            amount: amt(n),
            paid_by: "bank".into(),
        };
        p.lock().purchase_credit(HOLDER, &buy, Instant(12)).unwrap();
        if key == "back" {
            p.lock()
                .purchase_returned(HOLDER, &buy, Instant(13))
                .unwrap();
        }
    }
    let bought = read(&k, HOLDER, "1970-01-01");
    assert_eq!(balances(&bought), ["0", "0", "0", "9.11"]);
    assert!(lines(&bought, "changes").is_empty());
    assert!(lines(&bought, "fromAside").is_empty());
    let free = read(&k, HOLDER, "1970-01-04");
    assert_eq!(balances(&free), ["0", "9.11", "9.11", "0"]);
    let changed = lines(&free, "changes");
    assert_eq!(changed.len(), 1);
    assert_eq!(text(&changed[0], "kind"), "bought_free");
    assert_eq!(text(&changed[0], "at"), Instant(3 * DAY + 12).iso());
}
#[test]
fn missing_history_a_future_day_and_somebody_elses_account_give_no_number() {
    let Some(k) = setup() else { return };
    let ask = |day: &str| {
        call(
            &k,
            HOLDER,
            CUSTOMER,
            "spendingDay",
            &Json::obj([("day", Json::str(day))]),
        )
        .0
    };
    assert_ne!(ask("1970-01-07"), 200);
    assert_ne!(ask("1970-02-30"), 200);
    assert_ne!(
        call(
            &k,
            HOLDER,
            CUSTOMER,
            "spendingDay",
            &Json::obj([("day", Json::str("1970-01-01")), ("user", Json::str(OTHER))])
        )
        .0,
        200
    );
    for figures in ["stale", "unknown"] {
        crate::support::switch(k.money().0, HOLDER, |s| s.figures = figures.into());
        assert_ne!(ask("1970-01-01"), 200);
    }
    crate::support::switch(k.money().0, HOLDER, |s| {
        s.figures = "live".into();
        s.purchase_holds = "not_reported".into();
    });
    assert_ne!(ask("1970-01-01"), 200);
    crate::support::switch(k.money().0, HOLDER, |s| {
        s.purchase_holds = "reported".into()
    });
    assert_eq!(ask("1970-01-01"), 200);
    k.money().fund(HOLDER, None, "USDC", "11");
    assert_ne!(ask("1970-01-01"), 200);
}

#[test]
fn the_owner_can_match_a_deposit_and_a_move_home_and_a_released_bank_payment() {
    let Some(k) = setup() else { return };
    let p = k.money().0;
    let main = AccountRef::main(HOLDER, "USDC");
    let wallet = fees_account("USDC");
    let pot = AccountRef {
        space_id: Some(format!("bank-pay:{}", uuid())),
        ..main.clone()
    };
    let id = uuid();
    let go = |key: &str, from: &AccountRef, to: &AccountRef, n: &str, i: i64| {
        p.lock()
            .book
            .transfer(key, from, to, amt(n), Instant(i))
            .unwrap();
    };
    go("bank.pay-in:usdc:1:0xABC:2", &wallet, &main, "100.01", 1);
    go("aside", &main, &pot, "14.10", 2);
    go("release", &pot, &main, "14.10", 3);
    go(
        &format!("bank.transfer.own-move:{id}:1"),
        &main,
        &wallet,
        "35.20",
        4,
    );
    let day = read(&k, HOLDER, "1970-01-01");
    assert_eq!(balances(&day), ["0", "64.81", "0", "0"]);
    let rows = lines(&day, "changes");
    assert_eq!(
        rows.iter().map(|r| text(r, "kind")).collect::<Vec<_>>(),
        ["came", "bank_aside", "bank_back", "own_wallet"]
    );
    assert_eq!(text(rows[0].get("ref").unwrap(), "transaction"), "0xabc");
    assert_eq!(text(rows[0].get("ref").unwrap(), "log"), "2");
    assert_eq!(text(rows[3].get("ref").unwrap(), "id"), id);
    assert!(lines(&day, "fromAside").is_empty());
}

#[test]
fn a_closed_bank_confirms_absence_only_for_a_valid_day() {
    let Some(k) = with_clock(
        Opts {
            partner: None,
            ..Opts::default()
        },
        Default::default(),
        now,
    ) else {
        return;
    };
    assert_eq!(
        read(&k, HOLDER, "1970-01-01"),
        Json::obj([("held", Json::Bool(false)), ("noAccount", Json::Bool(true))])
    );
    let ask = |date: &str| {
        call(
            &k,
            HOLDER,
            CUSTOMER,
            "spendingDay",
            &Json::obj([("day", Json::str(date))]),
        )
    };
    for date in ["1970-01-07", "1970-02-30"] {
        assert_eq!(ask(date).0, 400);
    }
    // The installation used to offer Spending. Only its former customer has an unprovable statement.
    k.db.client().execute(
        "INSERT INTO bank.partner_moves(seq,key,id,kind,from_user,to_user,asset,amount,moved_at_ms)
         VALUES(1,'first','first','fund','source',$1,'USDC',10,1)",
        &[&HOLDER],
    ).unwrap();
    assert_eq!(ask("1970-01-01").0, 503);
    assert_eq!(
        read(&k, OTHER, "1970-01-01").get("noAccount"),
        Some(&Json::Bool(true))
    );
}

#[test]
fn only_a_known_absence_counts_as_no_spending_account() {
    let Some(k) = with_clock(
        Opts {
            partner: Some(crate::support::partner_of(&[OTHER])),
            ..Opts::default()
        },
        Default::default(),
        now,
    ) else {
        return;
    };
    let ask = || {
        call(
            &k,
            HOLDER,
            CUSTOMER,
            "spendingDay",
            &Json::obj([("day", Json::str("1970-01-01"))]),
        )
    };
    assert_eq!(
        ask().ok(),
        Json::obj([("held", Json::Bool(false)), ("noAccount", Json::Bool(true))])
    );
    let other = read(&k, OTHER, "1970-01-01");
    assert_eq!(other.get("held"), Some(&Json::Bool(true)));
    assert_eq!(balances(&other), ["0"; 4]);
    let p = k.money().0;
    crate::support::switch(p, HOLDER, |s| s.down = true);
    assert_eq!(ask().0, 503);
    crate::support::switch(p, HOLDER, |s| {
        s.down = false;
        s.figures = "stale".into()
    });
    assert_eq!(ask().0, 503);
    crate::support::switch(p, HOLDER, |s| s.figures = "live".into());
    // Even an empty account is evidence that the switch and the book disagree.
    p.lock()
        .book
        .add(&AccountRef::main(HOLDER, "USDC"), amt("0"))
        .unwrap();
    assert_eq!(ask().0, 503);
}
