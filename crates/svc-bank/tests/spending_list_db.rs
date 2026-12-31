#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "integration test"
)]
//! Every payment out of Spending or into it by bank is in the person's list once, says how far it is, and is nobody else's.
use crate::card_ops_kit::{
    CUSTOMER, CardAsk, HOLDER, Kit, OTHER, Opts, call, issue, kit, text, uuid,
};
use service_kit::json::Json;

fn rows(k: &Kit, user: &str) -> Vec<Json> {
    match call(k, user, CUSTOMER, "spending.list", &Json::Null)
        .ok()
        .get("rows")
    {
        Some(Json::Array(all)) => all.clone(),
        other => panic!("no rows: {other:?}"),
    }
}
/// Its kind, name, cents, what of it left, what waits in Spending for it, and how far it is.
fn line(row: &Json) -> [String; 6] {
    ["kind", "name", "cents", "gone", "waits", "stage"].map(|key| text(row, key))
}
struct Notice<'a> {
    purchase: &'a str,
    kind: &'a str,
    /// Held, taken, given back: as it stands after this one.
    stands: [i64; 3],
    hold: i64,
    capture: i64,
}
fn notice(k: &Kit, card: &str, n: &Notice<'_>) {
    let body = r#"{"shop":{"name":"Corner Café"},"minor":"450"}"#;
    k.db.client()
        .execute(
            "INSERT INTO bank.card_notices(event_id,card_id,purchase,body,notice,at_ms,hold,capture,release,refund,review,held,charged,returned,excess,disputed,deadline,closed,done)
             VALUES($1,$2::text::uuid,$3,$4,$5,0,$6,$7,0,0,0,$8,$9,$10,0,0,0,false,true)",
            &[&uuid(), &card, &n.purchase, &body, &n.kind, &n.hold, &n.capture, &n.stands[0], &n.stands[1], &n.stands[2]],
        )
        .unwrap();
}

#[test]
fn each_payment_is_one_line_from_its_hold_to_its_refund_and_only_its_owner_sees_it() {
    let Some(k) = kit(Opts::default()) else {
        return;
    };
    let card = issue(&k, CardAsk::default());
    let ask = |purchase, stands, kind, hold, capture| {
        notice(
            &k,
            &card,
            &Notice {
                purchase,
                kind,
                stands,
                hold,
                capture,
            },
        )
    };
    ask("a", [450, 0, 0], "ask", 450, 0);
    assert_eq!(
        rows(&k, HOLDER).iter().map(line).collect::<Vec<_>>(),
        [["card", "Corner Café", "450", "0", "450", "held"]]
    );
    let id = text(&rows(&k, HOLDER)[0], "id");
    ask("a", [0, 450, 0], "cleared", 0, 450);
    assert_eq!(
        line(&rows(&k, HOLDER)[0]),
        ["card", "Corner Café", "450", "450", "0", "paid"]
    );
    ask("a", [0, 450, 150], "refund", 0, 0);
    assert_eq!(
        line(&rows(&k, HOLDER)[0]),
        ["card", "Corner Café", "450", "300", "0", "partly_returned"]
    );
    ask("a", [0, 450, 450], "refund", 0, 0);
    assert_eq!(
        line(&rows(&k, HOLDER)[0]),
        ["card", "Corner Café", "450", "0", "0", "returned"]
    );
    assert_eq!(rows(&k, HOLDER).len(), 1);
    assert_eq!(text(&rows(&k, HOLDER)[0], "id"), id);
    // One that was held and never taken stays in the list. One that was refused moved nothing.
    ask("b", [200, 0, 0], "ask", 200, 0);
    ask("b", [0, 0, 0], "released", 0, 0);
    ask("c", [0, 0, 0], "ask", 0, 0);
    let mut stages: Vec<_> = rows(&k, HOLDER).iter().map(line).collect();
    stages.sort();
    assert_eq!(
        stages,
        [
            ["card", "Corner Café", "200", "0", "0", "released"],
            ["card", "Corner Café", "450", "0", "0", "returned"]
        ]
    );

    let bill = |user: &str, label: &str, stage: &str| {
        k.db.client()
            .execute(
                "INSERT INTO bank.dated_bills(id,user_id,label,amount,due_at,stage,receipt,retry_at) VALUES($1::text::uuid,$2,$3,210.05,now()+interval '1 day',$4,$5,now())",
                &[&uuid(), &user, &label, &stage, &(stage == "paid").then_some("a receipt")],
            )
            .unwrap();
    };
    bill(HOLDER, "Rent", "reserved");
    bill(HOLDER, "Power", "waiting");
    bill(HOLDER, "Water", "paid");
    bill(HOLDER, "Gas", "cancelled");
    bill(HOLDER, "Phone", "cancelled");
    bill(OTHER, "Somebody’s rent", "paid");
    // Money was set aside for this one before it was called off. For the other one, none ever was.
    k.db.client()
        .batch_execute(&format!(
            "INSERT INTO bank.partner_moves(seq,key,id,kind,from_user,to_user,to_space,asset,amount,moved_at_ms)
             SELECT 1000000,'phone','phone','move','{HOLDER}','{HOLDER}','bill:'||id,'USDC',210.05,0 FROM bank.dated_bills WHERE label='Phone'"
        ))
        .unwrap();
    k.db.client()
        .batch_execute(&format!(
            "INSERT INTO bank.receiving_accounts(user_id,owner) VALUES('{HOLDER}',gen_random_uuid());
             INSERT INTO bank.arrivals(bank_id,user_id,seq,cents,stage) VALUES('in-1','{HOLDER}',1,10000,'credited'),('in-2','{HOLDER}',2,500,'recalled'),('in-3','{HOLDER}',3,700,'review'),('in-4','{HOLDER}',4,800,'missing')"
        ))
        .unwrap();
    let mut all: Vec<_> = rows(&k, HOLDER)
        .iter()
        .map(line)
        .filter(|l| l[0] != "card")
        .collect();
    all.sort();
    assert_eq!(
        all,
        [
            ["arrival", "null", "10000", "-10000", "0", "paid"],
            ["arrival", "null", "500", "0", "0", "returned"],
            // Asked for back, and still there.
            ["arrival", "null", "700", "-700", "0", "review"],
            ["arrival", "null", "800", "0", "0", "review"],
            ["bill", "Phone", "21005", "0", "0", "cancelled"],
            ["bill", "Rent", "21005", "0", "21005", "set_aside"],
            ["bill", "Water", "21005", "21005", "0", "paid"],
        ]
    );
    // A bill says the day it is to go. Nothing else has one.
    for row in rows(&k, HOLDER) {
        let is_bill = text(&row, "kind") == "bill";
        let due = text(&row, "dueMs");
        assert_eq!(due.parse::<i64>().is_ok(), is_bill, "{due}");
    }
    assert_eq!(
        rows(&k, OTHER).iter().map(line).collect::<Vec<_>>(),
        [["bill", "Somebody’s rent", "21005", "21005", "0", "paid"]]
    );

    // Called off or handed over: what the bank's own book says of the money, says the list.
    let (payee, plan) = (uuid(), uuid());
    k.db.client()
        .batch_execute(&format!(
            "INSERT INTO bank.test_payees(id,user_id,token,name,country,tail,currency) VALUES('{payee}','{OTHER}','gb','Cottage','GB','0001','GBP');
             INSERT INTO bank.bank_plans(id,user_id,payee,minor,debit,source,cadence,times,first_ms) VALUES('{plan}','{OTHER}','{payee}',1001,1252,'bill','monthly',5,0)"
        ))
        .unwrap();
    let steps = [
        ("Never set aside", "cancelling", 0),
        ("Set aside", "cancelling", 1),
        ("Left before that", "cancelling", 2),
        ("Not handed over", "submitting", 1),
        ("Handed over", "submitting", 2),
    ];
    for (n, (label, stage, moves)) in (0_i64..).zip(steps) {
        let id = uuid();
        k.db.client()
            .batch_execute(&format!(
                "INSERT INTO bank.dated_bills(id,user_id,label,amount,due_at,stage,retry_at,bank_routed) VALUES('{id}','{OTHER}','{label}',12.52,now(),'reserved',now(),true);
                 INSERT INTO bank.bank_orders(id,plan,occurrence,due_ms,retry_ms,stage) VALUES('{id}','{plan}',{n},0,0,'{stage}');
                 INSERT INTO bank.partner_moves(seq,key,id,kind,from_user,to_user,to_space,asset,amount,moved_at_ms)
                 SELECT 1000001+{n}*2+part,'dated-bill:{id}:'||leg,'{id}'||leg,'move','{OTHER}','{OTHER}','bill:{id}','USDC',12.52,0
                 FROM (VALUES (0,'reserve'),(1,'pay')) legs(part,leg) WHERE part<{moves}"
            ))
            .unwrap();
    }
    let mut bank: Vec<_> = rows(&k, OTHER)
        .iter()
        .map(line)
        .filter(|l| l[0] == "bank")
        .collect();
    bank.sort();
    assert_eq!(
        bank,
        [
            ["bank", "Handed over", "1252", "1252", "0", "on_way"],
            ["bank", "Left before that", "1252", "1252", "0", "review"],
            ["bank", "Not handed over", "1252", "0", "1252", "set_aside"],
            ["bank", "Set aside", "1252", "0", "1252", "set_aside"],
        ]
    );
}
