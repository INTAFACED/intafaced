use super::*;

#[test]
fn money_arriving_on_the_due_millisecond_can_still_pay_this_month() {
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank, true) else {
        return;
    };
    let id = uuid();
    let bill = rent(&id, &payee, "4900");
    let first = call(&k, HOLDER, CUSTOMER, "bankPay.schedule", &bill).ok();
    assert_eq!(text(&first, "stage"), "waiting");
    run(&k, "2027-01-30T23:09:59.500Z");
    assert_eq!(text(&orders(&k)[0], "stage"), "waiting");
    CLOCK.set(at("2027-01-30T23:10:00Z"));
    k.money().fund(HOLDER, None, "USDC", "49");
    k.door.run_bank_orders().unwrap();
    let rows = orders(&k);
    let paid = rows.iter().find(|o| text(o, "id") == id).unwrap();
    assert_eq!(text(paid, "stage"), "accepted");
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "0");
}

#[test]
fn turning_off_monthly_bills_allows_stopping_but_never_creates_a_month_on_skip() {
    let bank = PretendBank::start();
    let Some((k, payee)) = setup(&bank, false) else {
        return;
    };
    k.money().fund(HOLDER, None, "USDC", "100");
    let id = uuid();
    let mut bill = change(
        &change(&rent(&id, &payee, "4900"), "cadence", "once"),
        "times",
        "1",
    );
    if let Json::Object(fields) = &mut bill {
        fields.retain(|(name, _)| !matches!(name.as_str(), "nextMs" | "timeZone"));
    }
    call(&k, HOLDER, CUSTOMER, "bankPay.schedule", &bill).ok();
    // Restore a plan saved before monthly bills were switched off.
    k.db.client().execute(
        "UPDATE bank.bank_plans SET cadence='monthly', monthly_zone='Europe/Berlin',
         monthly_start='2027-01-31 00:10'::timestamp, monthly_due_ms=first_ms WHERE id=$1::text::uuid",
        &[&id],
    ).unwrap();
    let skip = Json::obj([("monthlyPlan", Json::str(&id)), ("skip", Json::str(&id))]);
    assert_ne!(call(&k, HOLDER, CUSTOMER, "bankPay.cancel", &skip).0, 200);
    let rows = orders(&k);
    assert_eq!(rows.len(), 1);
    assert_eq!(text(&rows[0], "stage"), "reserved");
    call(
        &k,
        HOLDER,
        CUSTOMER,
        "bankPay.cancel",
        &Json::obj([("id", Json::str(&id))]),
    )
    .ok();
    assert_eq!(text(&orders(&k)[0], "stage"), "cancelled");
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "100");
}
