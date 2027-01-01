use super::super::{AutomationsWiring, Trade, realised};
use super::*;
use std::sync::{Arc, Mutex};

fn payday(mut k: Kit) -> Kit {
    let mut wiring = AutomationsWiring::none();
    wiring.pay_yourself.realised = Some(Box::new(Trade(
        Arc::new(Mutex::new((realised("0", &[]), Vec::new()))),
        Arc::new(Mutex::new(None)),
    )));
    k.door = k.door.with_automations(wiring);
    k
}
fn bills(k: &Kit) -> Vec<Json> {
    let summary = call(k, HOLDER, CUSTOMER, "payYourself.summary", &Json::Null).ok();
    let Some(Json::Array(rows)) = summary.get("bills") else {
        panic!("no bills")
    };
    rows.clone()
}

#[test]
fn a_submitted_cancellation_keeps_the_bank_warning_on_both_lists_even_in_a_freeze() {
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank, true) else {
        return;
    };
    let k = payday(k);
    let id = uuid();
    k.money().fund(HOLDER, None, "USDC", "100");
    call(
        &k,
        HOLDER,
        CUSTOMER,
        "bankPay.schedule",
        &rent(&id, &payee, "4900"),
    )
    .ok();
    let mut db = k.db.client();
    db.execute(
        "UPDATE bank.bank_orders SET stage='cancelling' WHERE id=$1::text::uuid",
        &[&id],
    )
    .unwrap();
    db.execute(
        "UPDATE bank.dated_bills SET stage='cancelling',sent_at=due_at WHERE id=$1::text::uuid",
        &[&id],
    )
    .unwrap();
    CLOCK.set(at("2027-01-30T23:11:00Z"));
    let k = identity(k, vec![(clock().0, None)], true);
    for rows in [orders(&k), bills(&k)] {
        assert_eq!(text(&rows[0], "stage"), "cancelling");
        assert_eq!(text(rows[0].get("wait").unwrap(), "reason"), "bank");
    }
    assert_eq!(bills(&k)[0].get("releaseFrozen"), Some(&Json::Bool(false)));
}

// A saved calendar can outlive the setting that allowed it or the connection to the bank.
fn restored(enabled: bool) -> Option<(Kit, String)> {
    CLOCK.set(at("2027-01-01T00:00:00Z"));
    let env = [
        ("BANK_TEST_PARTNER".into(), "test".into()),
        (
            "BANK_MONTHLY_BILLS".into(),
            if enabled { "on" } else { "off" }.into(),
        ),
    ]
    .into_iter()
    .collect();
    let k = payday(identity(
        with_clock(Opts::default(), env, clock)?,
        vec![],
        false,
    ));
    let mut db = k.db.client();
    let id = uuid();
    let payee = uuid();
    let due = at("2027-01-30T23:10:00Z");
    db.execute("INSERT INTO bank.test_payees(id,user_id,token,name,country,tail,currency) VALUES($1::text::uuid,$2,'us','Test Apartment','US','0001','USD')",&[&payee,&HOLDER]).unwrap();
    db.execute("INSERT INTO bank.dated_bills(id,user_id,label,amount,due_at,stage,retry_at,bank_routed,payee,set_up_at) VALUES($1::text::uuid,$2,'Rent',49,'2027-01-30T23:10:00Z','reserved',now(),true,'us','2027-01-01T00:00:00Z')",&[&id,&HOLDER]).unwrap();
    db.execute("INSERT INTO bank.bank_plans(id,user_id,payee,minor,debit,source,cadence,times,first_ms,bill_label,monthly_zone,monthly_start,monthly_due_ms)
        VALUES($1::text::uuid,$2,$3::text::uuid,4900,4900,'bill','monthly',1,$4,'Rent','Europe/Berlin','2027-01-31 00:10',$4)",&[&id,&HOLDER,&payee,&due]).unwrap();
    db.execute("INSERT INTO bank.bank_orders(id,plan,occurrence,due_ms,retry_ms,stage) VALUES($1::text::uuid,$1::text::uuid,0,$2,0,'reserved')",&[&id,&due]).unwrap();
    k.money()
        .fund(HOLDER, Some(&format!("bill:{id}")), "USDC", "49");
    Some((k, id))
}

#[test]
fn skipping_offline_releases_the_reservation_once_and_keeps_one_successor() {
    let Some((k, id)) = restored(true) else {
        return;
    };
    let skip = Json::obj([("monthlyPlan", Json::str(&id)), ("skip", Json::str(&id))]);
    for _ in 0..2 {
        call(&k, HOLDER, CUSTOMER, "bankPay.cancel", &skip).ok();
        let rows = orders(&k);
        assert_eq!(rows.len(), 2);
        assert_eq!(text(&rows[1], "stage"), "cancelled");
        assert_eq!(text(&rows[0], "stage"), "waiting");
        assert_eq!(k.money().holds(HOLDER, None, "USDC"), "49");
    }
}

#[test]
fn disabled_months_never_promise_a_turn_or_departure_on_either_list() {
    let Some((k, id)) = restored(false) else {
        return;
    };
    let mut db = k.db.client();
    let feb = uuid();
    db.execute("INSERT INTO bank.dated_bills(id,user_id,label,amount,due_at,stage,retry_at,bank_routed,payee,set_up_at) VALUES($1::text::uuid,$2,'Rent',49,'2027-02-27T23:10:00Z','waiting',now(),true,'us','2027-01-01T00:00:00Z')",&[&feb,&HOLDER]).unwrap();
    db.execute("INSERT INTO bank.bank_orders(id,plan,occurrence,due_ms,retry_ms,stage) VALUES($1::text::uuid,$2::text::uuid,1,$3,0,'waiting')",&[&feb,&id,&at("2027-02-27T23:10:00Z")]).unwrap();
    for rows in [orders(&k), bills(&k)] {
        assert_eq!(rows.len(), 2);
        for row in rows {
            assert_eq!(
                row.get("wait"),
                Some(&Json::obj([("reason", Json::str("bank"))]))
            );
        }
    }
}
