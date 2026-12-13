#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test suite: a failure is the point"
)]

use k256::ecdsa::SigningKey;
use service_kit::json::Json;
use service_kit::money::{Amount, parse_amount};
use service_kit::time::Instant;
use sha3::{Digest, Keccak256};
use svc_bank::automations::own_moves::wallet::personal_message_hash;
use svc_bank::business::payouts::{bulk_pay_key, contractor_batch_key, crypto_payroll_key};
use svc_bank::partner::{AccountRef, MoveRequest, MovesQuery, Payee, TestPartner, payouts_account};
use svc_bank::transfers::step_up::Binding;

use crate::business_kit::{Bank, Mount, WRITE, bank_with, call, j, s, uuid};

const OWNER: &str = "00000000-0000-4000-8000-000000000001";
const A1: &str = "00000000-0000-4000-8000-000000000004";
const CONTRACTOR: &str = "00000000-0000-4000-8000-000000000008";
const IBANS: [&str; 3] = [
    "DE89370400440532013000",
    "GB82WEST12345698765432",
    "NL91ABNA0417164300",
];

fn csv() -> String {
    [
        "name,iban,amount,currency,reference".to_owned(),
        format!("TEST Ana,{},100.00,USDT,Nov", IBANS[0]),
        format!("TEST Ben,{},150.50,USDT,Nov", IBANS[1]),
        format!("TEST Cy,{},49.50,USDT,Nov", IBANS[2]),
        "TEST Dee,FR1420041010050500013M02606,12.3.4,USDT,Nov".to_owned(),
        format!("TEST Ana,{},100.00,USDT,Nov", IBANS[0]),
    ]
    .join("\n")
}

fn amt(v: &str) -> Amount {
    parse_amount(v).unwrap()
}

fn key(seed: &str) -> SigningKey {
    SigningKey::from_slice(&Keccak256::digest(seed.as_bytes())).unwrap()
}

fn business_key() -> SigningKey {
    key("TEST J-bank-21 business wallet")
}

fn other_key() -> SigningKey {
    key("TEST J-bank-21 someone else")
}

fn address_of(k: &SigningKey) -> String {
    let point = k.verifying_key().to_sec1_point(false);
    let hash = Keccak256::digest(&point.as_bytes()[1..]);
    format!(
        "0x{}",
        hash[12..]
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>()
    )
}

fn personal_sign(message: &str, k: &SigningKey) -> String {
    let (sig, id) = k.sign_prehash_recoverable(&personal_message_hash(message));
    let rs: [u8; 64] = sig.to_bytes().into();
    let hex: String = rs.iter().map(|b| format!("{b:02x}")).collect();
    format!("0x{hex}{:02x}", id.to_byte() + 27)
}

fn bank() -> Option<Bank> {
    bank_with(Mount {
        test_partner: true,
        ..Mount::default()
    })
}

fn partner(b: &Bank) -> &TestPartner {
    b.door.partner().partner.as_ref().unwrap()
}

fn business_ref(account_id: &str) -> AccountRef {
    AccountRef::main(&format!("business:{account_id}"), "USDT")
}

fn now() -> Instant {
    svc_bank::door::system_now()
}

fn held(b: &Bank, account_id: &str) -> Amount {
    partner(b)
        .lock()
        .report(&business_ref(account_id), now())
        .amount
        .unwrap()
}

fn moves(b: &Bank, account_id: &str) -> Vec<svc_bank::partner::Move> {
    partner(b).lock().moves(
        &format!("business:{account_id}"),
        &MovesQuery {
            limit: 50,
            before: None,
            asset_id: None,
            pay_ins: false,
        },
    )
}

fn moves_under(b: &Bank, account_id: &str, key: &str) -> Vec<svc_bank::partner::Move> {
    moves(b, account_id)
        .into_iter()
        .filter(|m| m.key == key)
        .collect()
}

fn ok(b: &Bank, user: &str, path: &str, input: &Json) -> Json {
    call(b, user, WRITE, path, input).ok()
}

fn code(b: &Bank, user: &str, path: &str, input: &Json) -> String {
    call(b, user, WRITE, path, input).code()
}

fn items(v: &Json) -> Vec<Json> {
    match v {
        Json::Array(a) => a.clone(),
        other => panic!("not an array: {}", other.compact()),
    }
}

fn obj(pairs: &[(&str, Json)]) -> Json {
    Json::Object(
        pairs
            .iter()
            .map(|(k, v)| ((*k).to_owned(), v.clone()))
            .collect(),
    )
}

fn st(v: &str) -> Json {
    Json::str(v)
}

fn business(b: &Bank, funded: &str, at_partner: bool) -> String {
    if at_partner {
        ok(b, OWNER, "testPartner.set", &j(r#"{"custody":"off"}"#));
    }
    let account_id = uuid();
    ok(
        b,
        OWNER,
        "business.create",
        &obj(&[
            ("accountId", st(&account_id)),
            ("name", st("TEST Payroll Ltd")),
            ("assetId", st("USDT")),
            ("spendThreshold", st("500")),
        ]),
    );
    if at_partner {
        ok(
            b,
            OWNER,
            "testPartner.fundBusiness",
            &obj(&[
                ("accountId", st(&account_id)),
                ("fundId", st(&format!("fund-{account_id}"))),
                ("amount", st(funded)),
            ]),
        );
    }
    ok(
        b,
        OWNER,
        "business.addMember",
        &obj(&[
            ("accountId", st(&account_id)),
            ("userId", st(A1)),
            ("role", st("checker")),
        ]),
    );
    account_id
}

fn import(b: &Bank, account_id: &str, run_id: &str, text: &str) -> Json {
    ok(
        b,
        OWNER,
        "businessPayouts.importRun",
        &obj(&[
            ("accountId", st(account_id)),
            ("runId", st(run_id)),
            ("csv", st(text)),
        ]),
    )
}

fn run_input(run_id: &str) -> Json {
    obj(&[("runId", st(run_id))])
}

fn ledger_untouched(b: &Bank) {
    assert_eq!(
        b.ledger.calls(),
        0,
        "the ledger posts nothing for any of this"
    );
}

#[test]
fn importing_holds_and_moves_nothing_and_under_the_threshold_it_is_one_instruction_sent_once() {
    let Some(b) = bank() else { return };
    let account_id = business(&b, "1000", true);
    let run_id = uuid();
    let run = import(&b, &account_id, &run_id, &csv());
    assert_eq!(s(&run, "status"), "draft");
    assert_eq!(s(&run, "total"), "300");
    assert_eq!(
        items(run.get("issues").unwrap())
            .iter()
            .map(|i| s(i, "code"))
            .collect::<Vec<_>>(),
        ["amount_invalid", "duplicate_line"]
    );
    assert_eq!(held(&b, &account_id), amt("1000"));
    assert!(moves(&b, &account_id).is_empty());

    let sent = ok(&b, OWNER, "businessPayouts.confirmRun", &run_input(&run_id));
    assert_eq!(s(&sent, "status"), "sent");
    assert_eq!(s(&sent, "partnerKey"), bulk_pay_key(&run_id));
    assert_eq!(held(&b, &account_id), amt("700"));
    assert_eq!(
        s(
            &ok(&b, OWNER, "businessPayouts.confirmRun", &run_input(&run_id)),
            "status"
        ),
        "sent"
    );
    let out = moves_under(&b, &account_id, &bulk_pay_key(&run_id));
    assert_eq!(out.len(), 1);
    assert_eq!(out[0].amount, amt("300"));
    let payees: Vec<(String, String, Amount, Option<String>)> = out[0]
        .payees
        .clone()
        .unwrap()
        .into_iter()
        .map(|p| (p.name, p.iban, p.amount, p.reference))
        .collect();
    let nov = Some("Nov".to_owned());
    assert_eq!(
        payees,
        vec![
            (
                "TEST Ana".to_owned(),
                IBANS[0].to_owned(),
                amt("100"),
                nov.clone()
            ),
            (
                "TEST Ben".to_owned(),
                IBANS[1].to_owned(),
                amt("150.5"),
                nov.clone()
            ),
            ("TEST Cy".to_owned(), IBANS[2].to_owned(), amt("49.5"), nov),
        ]
    );
    assert_eq!(s(&sent, "partnerPayees"), "3");
    ledger_untouched(&b);
}

#[test]
fn the_partner_refuses_an_instruction_whose_recipients_do_not_add_up_and_moves_nothing() {
    let Some(b) = bank() else { return };
    let account_id = business(&b, "1000", true);
    let key = format!("bank.business.bulk-pay:{}", uuid());
    let payee = |a: &str| Payee {
        name: "TEST Ana".to_owned(),
        iban: IBANS[0].to_owned(),
        amount: amt(a),
        reference: None,
    };
    for payees in [vec![payee("100")], vec![]] {
        let refused = partner(&b)
            .lock()
            .move_raw(
                &MoveRequest {
                    key: key.clone(),
                    from: business_ref(&account_id),
                    to: payouts_account("USDT"),
                    amount: amt("300"),
                    payees: Some(payees),
                },
                now(),
            )
            .unwrap_err();
        match refused {
            svc_bank::errors::Refusal::Bank(e) => {
                assert_eq!(e.row.code, "bank.partner_amount_invalid")
            }
            other => panic!("{other:?}"),
        }
    }
    assert!(moves(&b, &account_id).is_empty());
}

#[test]
fn a_second_run_cannot_reuse_or_blank_the_run_key() {
    let Some(b) = bank() else { return };
    let account_id = business(&b, "1000", true);
    let run_id = uuid();
    import(&b, &account_id, &run_id, &csv());
    let again = |id: &str, text: String| {
        call(
            &b,
            OWNER,
            WRITE,
            "businessPayouts.importRun",
            &obj(&[
                ("accountId", st(&account_id)),
                ("runId", st(id)),
                ("csv", st(&text)),
            ]),
        )
    };
    again(&run_id, format!("{}\n", csv())).refused("bank.business_request_conflict");
    assert_eq!(again("", csv()).trpc(), "BAD_REQUEST");
    assert_eq!(s(&again(&run_id, csv()).ok(), "id"), run_id);
}

#[test]
fn the_same_import_sent_several_times_at_once_is_one_run_and_every_call_gets_it_back() {
    let Some(b) = bank() else { return };
    let account_id = business(&b, "1000", true);
    for round in 0..5 {
        let id = uuid();
        let runs: Vec<Json> = std::thread::scope(|scope| {
            let handles: Vec<_> = (0..8)
                .map(|_| scope.spawn(|| import(&b, &account_id, &id, &csv())))
                .collect();
            handles.into_iter().map(|h| h.join().unwrap()).collect()
        });
        for r in &runs {
            assert_eq!(
                (
                    s(r, "id"),
                    s(r, "total"),
                    items(r.get("issues").unwrap()).len()
                ),
                (id.clone(), "300".to_owned(), 2),
                "round {round}"
            );
        }
        assert_eq!(
            b.count(&format!(
                "SELECT count(*)::int8 FROM bank.business_bulk_lines WHERE run_id = '{id}'::uuid"
            )),
            3
        );
    }
    assert_eq!(
        b.count(&format!(
            "SELECT count(*)::int8 FROM bank.business_bulk_runs WHERE account_id = '{account_id}'::uuid"
        )),
        5
    );
}

#[test]
fn at_or_above_the_threshold_it_waits_for_a_different_approver_then_sends_once() {
    let Some(b) = bank() else { return };
    let account_id = business(&b, "1000", true);
    let text = format!(
        "name,iban,amount,currency\nTEST Ana,{},300,USDT\nTEST Ben,{},200,USDT",
        IBANS[0], IBANS[1]
    );
    let run_id = uuid();
    import(&b, &account_id, &run_id, &text);
    let waiting = ok(&b, OWNER, "businessPayouts.confirmRun", &run_input(&run_id));
    assert_eq!(s(&waiting, "status"), "awaiting_approval");
    assert_eq!(s(&waiting, "threshold"), "500");
    assert_eq!(held(&b, &account_id), amt("1000"));
    assert_eq!(
        code(&b, OWNER, "businessPayouts.approveRun", &run_input(&run_id)),
        "bank.business_self_approve"
    );
    let sent = ok(&b, A1, "businessPayouts.approveRun", &run_input(&run_id));
    assert_eq!(s(&sent, "status"), "sent");
    assert_eq!(held(&b, &account_id), amt("500"));
    assert_eq!(
        moves_under(&b, &account_id, &bulk_pay_key(&run_id)).len(),
        1
    );
    ledger_untouched(&b);
}

/// A fresh confirmation by `user` for one call, bound to its fields as the router binds them.
fn confirmed(
    b: &Bank,
    user: &str,
    action_type: &'static str,
    key: &str,
    fields: &[(&str, &str)],
) -> String {
    b.approvals.approve(
        user,
        &Binding {
            action_type,
            operation_key: key.to_owned(),
            fields: fields
                .iter()
                .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
                .collect(),
        },
    )
}

fn stepped_run(run_id: &str, approval: &str) -> Json {
    obj(&[("runId", st(run_id)), ("stepUpApprovalId", st(approval))])
}

// Catches: the approval a run's threshold needs sending the whole run with no fresh step-up bound to that approver
// and run (#15532); the router arm compiles either way, the record's schema only admits the field, and every other
// payouts case runs with step-up off.
#[test]
fn with_step_up_on_the_last_approver_sends_the_run_only_with_a_fresh_confirmation_bound_to_them_and_the_run()
 {
    let Some(b) = bank_with(Mount {
        test_partner: true,
        step_up: true,
        ..Mount::default()
    }) else {
        return;
    };
    ok(&b, OWNER, "testPartner.set", &j(r#"{"custody":"off"}"#));
    let account_id = uuid();
    ok(
        &b,
        OWNER,
        "business.create",
        &obj(&[
            ("accountId", st(&account_id)),
            ("name", st("TEST Payroll Ltd")),
            ("assetId", st("USDT")),
            ("spendThreshold", st("500")),
        ]),
    );
    ok(
        &b,
        OWNER,
        "testPartner.fundBusiness",
        &obj(&[
            ("accountId", st(&account_id)),
            ("fundId", st(&format!("fund-{account_id}"))),
            ("amount", st("1000")),
        ]),
    );
    let member = confirmed(
        &b,
        OWNER,
        "bank.step_up.business.addMember",
        &format!("{account_id}:{A1}:checker"),
        &[
            ("actor", OWNER),
            ("accountId", &account_id),
            ("userId", A1),
            ("role", "checker"),
        ],
    );
    ok(
        &b,
        OWNER,
        "business.addMember",
        &obj(&[
            ("accountId", st(&account_id)),
            ("userId", st(A1)),
            ("role", st("checker")),
            ("stepUpApprovalId", st(&member)),
        ]),
    );
    let text = format!(
        "name,iban,amount,currency\nTEST Ana,{},300,USDT\nTEST Ben,{},200,USDT",
        IBANS[0], IBANS[1]
    );
    let run_id = uuid();
    import(&b, &account_id, &run_id, &text);
    let confirm = confirmed(
        &b,
        OWNER,
        "bank.step_up.businessPayouts.confirmRun",
        &run_id,
        &[("actor", OWNER), ("runId", &run_id)],
    );
    let waiting = ok(
        &b,
        OWNER,
        "businessPayouts.confirmRun",
        &stepped_run(&run_id, &confirm),
    );
    assert_eq!(s(&waiting, "status"), "awaiting_approval");

    // The last approval with no fresh confirmation: refused, nothing sent, the run still waits.
    assert_eq!(
        code(&b, A1, "businessPayouts.approveRun", &run_input(&run_id)),
        "bank.step_up_required"
    );
    // A confirmation bound to another approver, or to another run, does not stand in for A1's on this run.
    let owners = confirmed(
        &b,
        OWNER,
        "bank.step_up.businessPayouts.approveRun",
        &run_id,
        &[("actor", OWNER), ("runId", &run_id)],
    );
    assert!(matches!(
        code(
            &b,
            A1,
            "businessPayouts.approveRun",
            &stepped_run(&run_id, &owners)
        )
        .as_str(),
        "bank.step_up_required" | "bank.step_up_mismatch"
    ));
    let other_run = uuid();
    let elsewhere = confirmed(
        &b,
        A1,
        "bank.step_up.businessPayouts.approveRun",
        &other_run,
        &[("actor", A1), ("runId", &other_run)],
    );
    assert_eq!(
        code(
            &b,
            A1,
            "businessPayouts.approveRun",
            &stepped_run(&run_id, &elsewhere)
        ),
        "bank.step_up_mismatch"
    );
    assert_eq!(held(&b, &account_id), amt("1000"));
    assert!(moves_under(&b, &account_id, &bulk_pay_key(&run_id)).is_empty());
    assert_eq!(
        s(
            &ok(&b, A1, "businessPayouts.run", &run_input(&run_id)),
            "status"
        ),
        "awaiting_approval"
    );

    // With A1's own confirmation for this run: sent once.
    let fresh = confirmed(
        &b,
        A1,
        "bank.step_up.businessPayouts.approveRun",
        &run_id,
        &[("actor", A1), ("runId", &run_id)],
    );
    let sent = ok(
        &b,
        A1,
        "businessPayouts.approveRun",
        &stepped_run(&run_id, &fresh),
    );
    assert_eq!(s(&sent, "status"), "sent");
    assert_eq!(held(&b, &account_id), amt("500"));
    assert_eq!(
        moves_under(&b, &account_id, &bulk_pay_key(&run_id)).len(),
        1
    );
    ledger_untouched(&b);
}

#[test]
fn an_unfunded_run_sends_nothing_and_a_lost_answer_is_read_back_by_its_key_and_paid_once() {
    let Some(b) = bank() else { return };
    let account_id = business(&b, "100", true);
    let run_id = uuid();
    import(&b, &account_id, &run_id, &csv());
    assert_eq!(
        code(&b, OWNER, "businessPayouts.confirmRun", &run_input(&run_id)),
        "bank.bulk_run_unfunded"
    );
    assert_eq!(
        s(
            &ok(&b, OWNER, "businessPayouts.run", &run_input(&run_id)),
            "status"
        ),
        "draft"
    );
    ok(
        &b,
        OWNER,
        "testPartner.fundBusiness",
        &obj(&[
            ("accountId", st(&account_id)),
            ("fundId", st(&format!("top-{account_id}"))),
            ("amount", st("900")),
        ]),
    );
    {
        let mut p = partner(&b).lock();
        let user = format!("business:{account_id}");
        let mut sw = p.board.read(&user, Clone::clone);
        "lost".clone_into(&mut sw.next_reply);
        p.board.set(&user, sw);
    }
    assert_eq!(
        code(&b, OWNER, "businessPayouts.confirmRun", &run_input(&run_id)),
        "bank.partner_reply_lost"
    );
    assert_eq!(
        s(
            &ok(&b, OWNER, "businessPayouts.run", &run_input(&run_id)),
            "status"
        ),
        "sending"
    );
    assert_eq!(
        s(
            &ok(&b, OWNER, "businessPayouts.confirmRun", &run_input(&run_id)),
            "status"
        ),
        "sent"
    );
    assert_eq!(
        moves_under(&b, &account_id, &bulk_pay_key(&run_id)).len(),
        1
    );
    assert_eq!(held(&b, &account_id), amt("700"));
}

fn add_contractor(b: &Bank, account_id: &str, contractor_id: &str, iban: &str) {
    ok(
        b,
        OWNER,
        "businessPayouts.addContractor",
        &obj(&[
            ("accountId", st(account_id)),
            ("contractorId", st(contractor_id)),
            ("name", st("TEST Dev Co")),
            ("email", Json::Null),
            ("iban", st(iban)),
            ("walletAddress", Json::Null),
        ]),
    );
}

fn add_invoice(b: &Bank, contractor_id: &str, number: &str, amount: &str) -> Json {
    ok(
        b,
        OWNER,
        "businessPayouts.addInvoice",
        &obj(&[
            ("contractorId", st(contractor_id)),
            ("invoiceId", st(&uuid())),
            ("number", st(number)),
            ("amount", st(amount)),
            ("dueDate", Json::Null),
        ]),
    )
}

fn pay_batch(account_id: &str, batch_id: &str, invoice_id: &str) -> Json {
    obj(&[
        ("accountId", st(account_id)),
        ("batchId", st(batch_id)),
        ("invoiceIds", Json::Array(vec![st(invoice_id)])),
    ])
}

fn first_invoice_status(b: &Bank, account_id: &str) -> String {
    let list = ok(
        b,
        OWNER,
        "businessPayouts.contractors",
        &obj(&[("accountId", st(account_id))]),
    );
    s(
        &items(items(&list)[0].get("invoices").unwrap())[0],
        "status",
    )
}

#[test]
fn a_contractor_with_an_invoice_of_500_paid_as_a_batch_under_the_approval_rules_once() {
    let Some(b) = bank() else { return };
    let account_id = business(&b, "1000", true);
    b.sql()
        .execute(
            "INSERT INTO bank.business_payment_rules (id, account_id, over_amount, payee, payment_type, approvals, created_by) \
             VALUES ($1::text::uuid, $2::text::uuid, 100, NULL, NULL, 1, $3)",
            &[&uuid(), &account_id, &OWNER],
        )
        .unwrap();
    let contractor_id = uuid();
    add_contractor(&b, &account_id, &contractor_id, IBANS[0]);
    let c = add_invoice(&b, &contractor_id, "TEST-INV-1", "500.00");
    let invoices = items(c.get("invoices").unwrap());
    assert_eq!(
        invoices
            .iter()
            .map(|i| (s(i, "number"), s(i, "amount"), s(i, "status")))
            .collect::<Vec<_>>(),
        [("TEST-INV-1".to_owned(), "500".to_owned(), "open".to_owned())]
    );
    assert_eq!(s(&c, "ibanLast4"), "3000");
    let invoice_id = s(&invoices[0], "id");
    let batch_id = uuid();
    let waiting = ok(
        &b,
        OWNER,
        "businessPayouts.payBatch",
        &pay_batch(&account_id, &batch_id, &invoice_id),
    );
    assert_eq!(s(&waiting, "status"), "awaiting_approval");
    assert_eq!(s(&waiting, "partnerKey"), contractor_batch_key(&batch_id));
    assert_eq!(held(&b, &account_id), amt("1000"));
    let approve = obj(&[("batchId", st(&batch_id))]);
    assert_eq!(
        code(&b, OWNER, "businessPayouts.approveBatch", &approve),
        "bank.business_self_approve"
    );
    assert_eq!(
        code(
            &b,
            OWNER,
            "businessPayouts.payBatch",
            &pay_batch(&account_id, &uuid(), &invoice_id)
        ),
        "bank.contractor_invoice_not_open"
    );
    let sent = ok(&b, A1, "businessPayouts.approveBatch", &approve);
    assert_eq!(s(&sent, "status"), "sent");
    assert_eq!(held(&b, &account_id), amt("500"));
    let out = moves_under(&b, &account_id, &contractor_batch_key(&batch_id));
    assert_eq!(out.len(), 1);
    let payees: Vec<_> = out[0]
        .payees
        .clone()
        .unwrap()
        .into_iter()
        .map(|p| (p.name, p.iban, p.amount, p.reference))
        .collect();
    assert_eq!(
        payees,
        vec![(
            "TEST Dev Co".to_owned(),
            IBANS[0].to_owned(),
            amt("500"),
            Some("TEST-INV-1".to_owned())
        )]
    );
    assert_eq!(s(&sent, "partnerPayees"), "1");
    assert_eq!(first_invoice_status(&b, &account_id), "paid");
    ledger_untouched(&b);
}

#[test]
fn with_no_partner_payout_rail_the_intent_is_kept_refused_with_rail_bank_and_nothing_moves() {
    let Some(b) = bank() else { return };
    let account_id = business(&b, "0", false);
    let contractor_id = uuid();
    add_contractor(&b, &account_id, &contractor_id, IBANS[1]);
    let c = add_invoice(&b, &contractor_id, "TEST-INV-2", "500");
    let invoice_id = s(&items(c.get("invoices").unwrap())[0], "id");
    let batch = ok(
        &b,
        OWNER,
        "businessPayouts.payBatch",
        &pay_batch(&account_id, &uuid(), &invoice_id),
    );
    assert_eq!(s(&batch, "status"), "refused");
    assert_eq!(s(&batch, "refusalCode"), "rail.bank");
    assert_eq!(first_invoice_status(&b, &account_id), "open");
    ledger_untouched(&b);
}

#[test]
#[allow(
    clippy::too_many_lines,
    reason = "one story, as the TypeScript's test tells it"
)]
fn contractor_self_onboarding_once_and_each_crypto_payroll_run_signed_by_the_business_own_wallet_only()
 {
    let Some(b) = bank() else { return };
    let account_id = business(&b, "1000", true);
    let invite = ok(
        &b,
        OWNER,
        "businessPayouts.createInvite",
        &obj(&[("accountId", st(&account_id))]),
    );
    let token = s(&invite, "token");
    let info = ok(
        &b,
        CONTRACTOR,
        "businessPayouts.inviteInfo",
        &obj(&[("token", st(&token))]),
    );
    assert_eq!(
        info.compact(),
        r#"{"businessName":"TEST Payroll Ltd","open":true}"#
    );
    let wallet = address_of(&other_key());
    let join = |user: &str, name: &str| {
        call(
            &b,
            user,
            WRITE,
            "businessPayouts.joinAsContractor",
            &obj(&[
                ("token", st(&token)),
                ("name", st(name)),
                ("email", Json::Null),
                ("iban", Json::Null),
                ("walletAddress", st(&wallet)),
            ]),
        )
    };
    let joined = join(CONTRACTOR, "TEST Remote Dev").ok();
    join(A1, "x").refused("bank.contractor_invite_used");
    let payroll_id = uuid();
    let create = || {
        obj(&[
            ("accountId", st(&account_id)),
            ("payrollId", st(&payroll_id)),
            ("name", st("TEST Monthly")),
            ("dayOfMonth", Json::int(25)),
            (
                "members",
                Json::Array(vec![obj(&[
                    ("contractorId", st(&s(&joined, "contractorId"))),
                    ("amount", st("250")),
                ])]),
            ),
        ])
    };
    assert_eq!(
        code(&b, OWNER, "businessPayouts.createPayroll", &create()),
        "bank.payroll_wallet_missing"
    );
    let address = address_of(&business_key());
    let offer = ok(
        &b,
        OWNER,
        "businessPayouts.walletOffer",
        &obj(&[("accountId", st(&account_id)), ("address", st(&address))]),
    );
    let connect = |offer: &Json, k: &SigningKey| {
        call(
            &b,
            OWNER,
            WRITE,
            "businessPayouts.connectWallet",
            &obj(&[
                ("offerId", st(&s(offer, "offerId"))),
                ("signature", st(&personal_sign(&s(offer, "message"), k))),
            ]),
        )
    };
    connect(&offer, &other_key()).refused("bank.payroll_signature_invalid");
    assert_eq!(
        s(&connect(&offer, &business_key()).ok(), "address"),
        address
    );
    ok(&b, OWNER, "businessPayouts.createPayroll", &create());
    let prepare = |period: &str| {
        call(
            &b,
            OWNER,
            WRITE,
            "businessPayouts.prepareRun",
            &obj(&[("payrollId", st(&payroll_id)), ("period", st(period))]),
        )
    };
    let prepared = prepare("2026-12").ok();
    let run = items(prepared.get("runs").unwrap())[0].clone();
    assert_eq!(
        s(&run, "runKey"),
        crypto_payroll_key(&payroll_id, "2026-12")
    );
    assert_eq!(
        items(run.get("payslips").unwrap())
            .iter()
            .map(|p| (s(p, "name"), s(p, "amount"), s(p, "walletAddress")))
            .collect::<Vec<_>>(),
        [(
            "TEST Remote Dev".to_owned(),
            "250".to_owned(),
            wallet.clone()
        )]
    );
    assert_eq!(items(prepare("2026-12").ok().get("runs").unwrap()).len(), 1);
    let sign = |run: &Json, k: &SigningKey| {
        call(
            &b,
            OWNER,
            WRITE,
            "businessPayouts.signRun",
            &obj(&[
                ("runId", st(&s(run, "id"))),
                ("signature", st(&personal_sign(&s(run, "message"), k))),
            ]),
        )
    };
    sign(&run, &other_key()).refused("bank.payroll_signature_invalid");
    let signed = sign(&run, &business_key()).ok();
    let first = &items(signed.get("runs").unwrap())[0];
    assert_eq!(s(first, "status"), "signed");
    assert_eq!(s(first, "walletAddress"), address);

    let later = items(prepare("2027-01").ok().get("runs").unwrap())
        .into_iter()
        .find(|r| s(r, "period") == "2027-01")
        .unwrap();
    let next = ok(
        &b,
        OWNER,
        "businessPayouts.walletOffer",
        &obj(&[
            ("accountId", st(&account_id)),
            ("address", st(&address_of(&other_key()))),
        ]),
    );
    connect(&next, &other_key()).ok();
    sign(&later, &business_key()).refused("bank.payroll_wallet_missing");
    for month in 3..=12 {
        let period = format!("2027-{month:02}");
        let raced: Vec<String> = std::thread::scope(|scope| {
            let handles: Vec<_> = (0..8)
                .map(|_| scope.spawn(|| prepare(&period).code()))
                .collect();
            handles.into_iter().map(|h| h.join().unwrap()).collect()
        });
        assert!(raced.iter().all(|c| c == "ok"), "{period}: {raced:?}");
        let runs = b
            .sql()
            .query(
                "SELECT id::text FROM bank.business_crypto_payroll_runs WHERE payroll_id = $1::text::uuid AND period = $2",
                &[&payroll_id, &period],
            )
            .unwrap();
        assert_eq!(runs.len(), 1);
        let run_id: String = runs[0].get(0);
        assert_eq!(
            b.count(&format!(
                "SELECT count(*)::int8 FROM bank.business_crypto_payslips WHERE run_id = '{run_id}'::uuid"
            )),
            1
        );
    }
    assert_eq!(held(&b, &account_id), amt("1000"));
    ledger_untouched(&b);
}

#[test]
fn concurrent_identical_batches_both_return_the_paid_batch() {
    use std::time::{Duration, Instant as Clock};

    let Some(b) = bank() else { return };
    let account = business(&b, "1000", true);
    let contractor = uuid();
    add_contractor(&b, &account, &contractor, IBANS[0]);
    let invoice = add_invoice(&b, &contractor, "TEST-CONCURRENT", "50");
    let invoice_id = s(&items(invoice.get("invoices").unwrap())[0], "id");
    let batch_id = uuid();
    let body = pay_batch(&account, &batch_id, &invoice_id);

    let mut blocker = b.sql();
    let mut lock = blocker.transaction().unwrap();
    lock.query_one(
        "SELECT 1 FROM bank.business_contractor_invoices WHERE id = $1::text::uuid FOR UPDATE",
        &[&invoice_id],
    )
    .unwrap();
    let mut observer = b.sql();

    let (first, second) = std::thread::scope(|scope| {
        let ask = || call(&b, OWNER, WRITE, "businessPayouts.payBatch", &body);
        let first = scope.spawn(ask);
        let second = scope.spawn(ask);
        let deadline = Clock::now() + Duration::from_secs(5);
        let both_waiting = loop {
            let waiting: i64 = observer
                .query_one(
                    "SELECT count(*) FROM pg_stat_activity
                 WHERE datname = current_database() AND pid <> pg_backend_pid()
                   AND wait_event_type = 'Lock' AND query LIKE '%FOR UPDATE OF i%'",
                    &[],
                )
                .unwrap()
                .get(0);
            if waiting == 2 {
                break true;
            }
            if Clock::now() >= deadline {
                break false;
            }
            std::thread::sleep(Duration::from_millis(10));
        };
        lock.commit().unwrap();
        assert!(
            both_waiting,
            "both requests must be past the existing-batch lookup"
        );
        (first.join().unwrap(), second.join().unwrap())
    });

    assert_eq!(
        moves_under(&b, &account, &contractor_batch_key(&batch_id)).len(),
        1
    );
    for answer in [first, second] {
        let row = answer.ok();
        assert_eq!(s(&row, "id"), batch_id);
        assert_eq!(s(&row, "status"), "sent");
    }
}
