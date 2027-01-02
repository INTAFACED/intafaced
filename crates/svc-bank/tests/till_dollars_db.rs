#![allow(clippy::unwrap_used, clippy::expect_used, reason = "integration test")]
//! The same till in dollars: what guests pay goes to the owner's wallet, and the day closes to the cent beside a drawer of dollars. A stand-in answers as
//! svc-get-paid does (its own side: services/svc-get-paid/test/counter.test.ts).
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{
    Answer, CUSTOMER, HOLDER, Kit, OTHER, Opts, call_as, count, principal_in, text, uuid,
    with_settings,
};
use crate::shop_payments_db::identity;
use service_kit::json::{self, Json};
use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex},
};

const ONE: &str = "99999999-9999-4999-8999-999999999999";
const AT: &str = "2027-01-01T12:00:00.000Z";

#[derive(Clone)]
struct Sale {
    owner: String,
    amount: String,
    state: &'static str,
    backs: Vec<(String, &'static str, bool)>,
    /// When they were seen.
    back_at: &'static str,
    back_open: &'static str,
    refused_until: Option<&'static str>,
}
type Sales = Arc<Mutex<BTreeMap<String, Sale>>>;
fn said(id: &str, sale: &Sale) -> Json {
    let is_in = matches!(sale.state, "received" | "paid");
    let only = |text: &str| if is_in { Json::str(text) } else { Json::Null };
    let back = |(id, amount, done): &(String, &str, bool)| {
        Json::obj([
            ("id", Json::str(id)),
            ("amount", Json::str(*amount)),
            ("at", Json::str(sale.back_at)),
            ("final", Json::Bool(*done)),
        ])
    };
    Json::obj([
        ("id", Json::str(id)),
        ("code", Json::str(format!("code_{}", &id[..8]))),
        ("amount", Json::str(&sale.amount)),
        ("state", Json::str(sale.state)),
        ("payment", only(&format!("pay-{id}"))),
        ("at", only(AT)),
        ("backs", Json::Array(sale.backs.iter().map(back).collect())),
        ("backOpen", Json::str(sale.back_open)),
        (
            "refusedUntil",
            sale.refused_until.map_or(Json::Null, Json::str),
        ),
    ])
}
/// Every call of it can be made again. The first answer to a sale gets lost.
fn counter() -> (String, Sales) {
    let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
    let url = format!("http://{}", server.server_addr());
    let all = Sales::default();
    let ours = all.clone();
    std::thread::spawn(move || {
        let mut lost = false;
        for mut req in server.incoming_requests() {
            let mut body = String::new();
            req.as_reader().read_to_string(&mut body).unwrap();
            let asked = json::parse(&body).unwrap();
            let mut all = ours.lock().unwrap();
            let owner = text(&asked, "owner");
            let call = req.url().rsplit('/').next().unwrap().to_owned();
            let answer = match call.as_str() {
                "sell" => {
                    let id = text(&asked, "id");
                    let sale = all.entry(id.clone()).or_insert(Sale {
                        owner,
                        amount: text(&asked, "amount"),
                        state: "open",
                        backs: vec![],
                        back_at: AT,
                        back_open: "0",
                        refused_until: None,
                    });
                    said(&id, sale)
                }
                "end" => {
                    let id = text(&asked, "id");
                    let sale = all.get_mut(&id).unwrap();
                    assert_eq!(sale.owner, owner);
                    if sale.state == "open" {
                        sale.state = "over";
                    }
                    said(&id, sale)
                }
                _ => {
                    let Some(Json::Array(ids)) = asked.get("ids") else {
                        unreachable!()
                    };
                    let has = |id: &str| ids.iter().any(|one| *one == Json::str(id));
                    let sales = all
                        .iter()
                        .filter(|(id, sale)| {
                            sale.owner == owner
                                && (has(id) || !sale.backs.is_empty() || sale.back_open != "0")
                        })
                        .map(|(id, sale)| said(id, sale));
                    Json::obj([("sales", Json::Array(sales.collect()))])
                }
            };
            drop(all);
            if call == "sell" && !lost {
                lost = true;
                req.respond(tiny_http::Response::from_string("").with_status_code(502))
                    .unwrap();
            } else {
                req.respond(tiny_http::Response::from_string(answer.compact()))
                    .unwrap();
            }
        }
    });
    (url, all)
}
fn kit() -> Option<(Kit, Sales, PretendBank)> {
    let (url, sales) = counter();
    let bank = PretendBank::start();
    let mut settings = bank.settings();
    settings.extend([
        ("BANK_TEST_SALES_URL".to_owned(), url),
        ("BANK_TEST_SALES_SIGNING".to_owned(), uuid()),
    ]);
    let mut k = with_settings(Opts::default(), settings)?;
    let wired = identity(&k, false);
    k.door = k.door.with_transfers(wired);
    Some((k, sales, bank))
}
/// At the till in dollars, unless `till` says otherwise.
fn ask(k: &Kit, user: &str, path: &str, fields: &[(&str, &str)]) -> Answer {
    let mut all: Vec<(String, Json)> = fields
        .iter()
        .map(|(key, value)| ((*key).to_owned(), Json::str(*value)))
        .collect();
    if !fields.iter().any(|(key, _)| *key == "till") {
        all.push(("till".to_owned(), Json::str("usd")));
    }
    call_as(
        k,
        principal_in(user, CUSTOMER, ONE),
        &format!("bankPay.{path}"),
        &Json::Object(all),
    )
}
fn list(of: &Json, name: &str) -> Vec<Json> {
    match of.get(name) {
        Some(Json::Array(all)) => all.clone(),
        _ => Vec::new(),
    }
}
fn sell(k: &Kit, user: &str, id: &str, minor: &str) -> Answer {
    let what = ("what", "Flat white");
    ask(k, user, "till", &[("id", id), ("minor", minor), what])
}
fn set(sales: &Sales, id: &str, state: &'static str) {
    sales.lock().unwrap().get_mut(id).unwrap().state = state;
}

#[test]
fn a_day_in_dollars_has_its_own_cashiers_and_closes_to_the_cent() {
    let Some((k, sales, _bank)) = kit() else {
        return;
    };
    // Nothing is sold before the shop has a name, and this name may have any letters.
    assert_ne!(sell(&k, HOLDER, &uuid(), "450").0, 200);
    let shop = ask(&k, HOLDER, "tillShop", &[("name", "Café Löwe")]).ok();
    assert_eq!(text(&shop, "name"), "Café Löwe");
    let made = uuid();
    let hire = [("id", &*made), ("name", "Made"), ("pin", "482913")];
    ask(&k, HOLDER, "tillHire", &hire).ok();
    let enter = [("staff", &*made), ("pin", "482913")];
    ask(&k, OTHER, "tillEnter", &enter).ok();

    // The first answer got lost. Asked again, it is the same sale with the same code.
    let coffee = uuid();
    assert_ne!(sell(&k, OTHER, &coffee, "450").0, 200);
    let sold = sell(&k, OTHER, &coffee, "450").ok();
    assert_eq!(sell(&k, OTHER, &coffee, "450").ok(), sold);
    assert_eq!(
        (text(&sold, "by"), sales.lock().unwrap().len()),
        ("Made".into(), 1)
    );
    assert_eq!(sales.lock().unwrap()[&coffee].amount, "4.50");
    assert_eq!(sales.lock().unwrap()[&coffee].owner, HOLDER);

    let seen = |user: &str| list(&ask(&k, user, "tillSales", &[]).ok(), "sales");
    // A refused payment keeps the code for a while, and whoever stands at the till reads until when.
    for (until, says) in [(Some(AT), Json::str("1798804800000")), (None, Json::Null)] {
        sales
            .lock()
            .unwrap()
            .get_mut(&coffee)
            .unwrap()
            .refused_until = until;
        assert_eq!(seen(OTHER)[0].get("refusedUntilMs"), Some(&says));
    }

    // On its way it isn't paid. Then it is, whoever looks.
    set(&sales, &coffee, "received");
    assert_eq!(text(&seen(OTHER)[0], "onWay"), "received");
    assert_eq!(seen(OTHER)[0].get("arrivedMs"), Some(&Json::Null));
    set(&sales, &coffee, "paid");
    assert_eq!(text(&seen(OTHER)[0], "receipt"), format!("pay-{coffee}"));

    // Called off while nobody pays. Whoever was quicker stays paid.
    let (gone, quick) = (uuid(), uuid());
    for id in [&gone, &quick] {
        sell(&k, OTHER, id, "1000").ok();
    }
    set(&sales, &quick, "busy");
    let void = |id: &str| ask(&k, OTHER, "tillVoid", &[("id", id)]).ok();
    assert_eq!(void(&gone).get("closed"), Some(&Json::Bool(true)));
    assert_eq!(void(&quick).get("closed"), Some(&Json::Bool(false)));
    set(&sales, &quick, "paid");

    // A cashier reads nothing of the owner's, and the two shops of one person know nothing of each other.
    for path in ["tillDays", "tillBook"] {
        assert_ne!(ask(&k, OTHER, path, &[]).0, 200, "{path}");
    }
    assert!(list(&ask(&k, OTHER, "tillSales", &[]).ok(), "staff").is_empty());
    let hand = ("staff", &*made);
    let opens = [("id", &*uuid()), ("counted", "20000"), hand];
    ask(&k, OTHER, "tillDrawer", &opens).ok();
    let sale = uuid();
    let what = ("what", "Cake");
    let cash = [
        ("id", &*sale),
        ("minor", "725"),
        ("given", "1000"),
        what,
        hand,
    ];
    ask(&k, OTHER, "tillCash", &cash).ok();

    // 1.25 went back from the owner's wallet: first seen, and then for good.
    let back = uuid();
    for done in [false, true] {
        sales.lock().unwrap().get_mut(&coffee).unwrap().backs = vec![(back.clone(), "1.25", done)];
        let all = seen(HOLDER);
        let one = all.iter().find(|s| text(s, "id") == coffee).unwrap();
        assert_eq!(text(one, "refunded"), if done { "125" } else { "0" });
        assert_eq!(list(one, "refunds").len(), 1);
    }

    // Their own link, sold elsewhere, can go finer than a cent. It is no business of this till and stops nothing in it.
    sales.lock().unwrap().insert(
        uuid(),
        Sale {
            owner: HOLDER.into(),
            amount: "9.005".into(),
            state: "paid",
            backs: vec![(uuid(), "1.255", true)],
            back_at: AT,
            back_open: "3",
            refused_until: None,
        },
    );
    // Of this till's own sale it is named, and never rounded into the day.
    let odd = uuid();
    let backs = |all: Vec<(String, &'static str, bool)>| {
        sales.lock().unwrap().get_mut(&coffee).unwrap().backs = all;
    };
    backs(vec![
        (back.clone(), "1.25", true),
        (odd.clone(), "0.005", true),
    ]);
    let gaps = list(&ask(&k, HOLDER, "tillDays", &[]).ok(), "gaps");
    assert_eq!(gaps.len(), 1);
    assert_eq!(text(&gaps[0], "receipt"), odd);
    backs(vec![(back, "1.25", true)]);

    // 4.50 and 10.00 came, 1.25 went back, and 200.00 and 7.25 should be in the drawer.
    let days = ask(&k, HOLDER, "tillDays", &[]).ok();
    let open = days.get("open").unwrap();
    assert_eq!(
        ["sales", "gross", "back", "net"].map(|name| text(open, name)),
        ["2", "1450", "125", "1325"]
    );
    assert!(list(&days, "gaps").is_empty());
    let drawer = open.get("cash").unwrap();
    assert_eq!(text(drawer, "has"), "20725");
    let newest = text(drawer, "last");
    let day = uuid();
    let close = [("id", &*day), ("counted", "20725"), ("last", &*newest)];

    // One that we have as paid and that isn't there any more keeps the day open.
    set(&sales, &quick, "received");
    assert_eq!(
        ask(&k, HOLDER, "tillClose", &close).code(),
        "bank.till_day_open"
    );
    set(&sales, &quick, "paid");
    for _ in 0..2 {
        ask(&k, HOLDER, "tillClose", &close).ok();
    }
    // What is going back isn't in the day yet, so the day waits for it: first only signed, then in a block, then for good. It is a sale of the day before.
    let last = uuid();
    for (signed, seen, going) in [
        ("3.25", None, "325"),
        ("0", Some(false), "325"),
        ("0", Some(true), "0"),
    ] {
        {
            let mut all = sales.lock().unwrap();
            let one = all.get_mut(&quick).unwrap();
            one.back_open = signed;
            one.backs = seen
                .map(|done| (last.clone(), "3.25", done))
                .into_iter()
                .collect();
        }
        let days = ask(&k, HOLDER, "tillDays", &[]).ok();
        assert_eq!(text(&days, "going"), going);
        assert!(list(&days, "gaps").is_empty());
        if going != "0" {
            assert_eq!(
                ask(&k, HOLDER, "tillClose", &[("id", &*uuid())]).code(),
                "bank.till_refund_open"
            );
        }
    }
    ask(&k, HOLDER, "tillClose", &[("id", &*uuid())]).ok();
    let closed = list(&ask(&k, HOLDER, "tillDays", &[]).ok(), "days");
    assert_eq!(closed.len(), 2);
    assert_eq!(text(&closed[0], "net"), "-325");
    let closed = &closed[1..];
    assert_eq!(text(&closed[0], "net"), "1325");
    assert_eq!(text(closed[0].get("cash").unwrap(), "off"), "0");
    let Json::Array(lines) = ask(&k, HOLDER, "tillBook", &[("day", "1")]).ok() else {
        unreachable!()
    };
    // Two with a code, one in cash and one back.
    assert_eq!(lines.len(), 4);
}

// Catches: a cashier who can't ask while the guest still stands there, and a "no" on the owner's Home to dollars that they signed already.
#[test]
fn a_cashier_asks_before_the_sale_is_final_and_a_signed_refund_answers_it() {
    let Some((k, sales, _bank)) = kit() else {
        return;
    };
    ask(&k, HOLDER, "tillShop", &[("name", "Corner")]).ok();
    let made = uuid();
    let hire = [("id", &*made), ("name", "Made"), ("pin", "482913")];
    ask(&k, HOLDER, "tillHire", &hire).ok();
    let enter = [("staff", &*made), ("pin", "482913")];
    ask(&k, OTHER, "tillEnter", &enter).ok();
    let sale = uuid();
    sell(&k, OTHER, &sale, "4500");
    sell(&k, OTHER, &sale, "4500").ok();

    let first = uuid();
    let wants = |id: &str, minor: &str| {
        let input = [("id", id), ("sale", sale.as_str()), ("minor", minor)];
        ask(&k, OTHER, "tillAsk", &input)
    };
    let home = || {
        let said = call_as(
            &k,
            principal_in(HOLDER, CUSTOMER, ONE),
            "bankPay.tillAsks",
            &Json::Null,
        );
        list(&said.ok(), "asks")
    };
    let reads = |user: &str| list(&ask(&k, user, "tillSales", &[]).ok(), "asks");
    // What the page of the sale says is going back, to whoever stands at the till.
    let going = |user: &str| {
        list(&ask(&k, user, "tillSales", &[]).ok(), "sales")[0]
            .get("backAgreed")
            .cloned()
    };
    let signs = |cents: &'static str| {
        sales.lock().unwrap().get_mut(&sale).unwrap().back_open = cents;
    };
    // Nobody has paid, or somebody is only about to.
    for state in ["open", "busy"] {
        set(&sales, &sale, state);
        assert_eq!(wants(&first, "4050").code(), "bank.shop_refund_refused");
    }
    set(&sales, &sale, "received");
    assert_eq!(wants(&first, "4501").code(), "bank.shop_refund_refused");
    for _ in 0..2 {
        wants(&first, "4050").ok();
    }
    assert_eq!(home().len(), 1);
    assert_eq!(text(&home()[0], "till"), "usd");

    // The owner signs, and it waits for the sale to be final. Nobody asks them any more, and the cashier reads that it is agreed.
    signs("40.50");
    assert!(home().is_empty());
    assert!(reads(HOLDER).is_empty());
    assert_eq!(reads(OTHER)[0].get("agreed"), Some(&Json::Bool(true)));
    assert_eq!(wants(&uuid(), "100").code(), "bank.shop_refund_refused");
    // The sum is the one that was signed, whatever was asked for.
    signs("30.25");
    for user in [HOLDER, OTHER] {
        assert_eq!(going(user), Some(Json::str("3025")));
    }
    // They cancel it, so the question stands again.
    signs("0");
    assert_eq!(home().len(), 1);
    assert_eq!(going(OTHER), Some(Json::Null));
    assert_eq!(reads(OTHER)[0].get("agreed"), Some(&Json::Bool(false)));

    // It left once the sale was final.
    {
        let mut all = sales.lock().unwrap();
        let one = all.get_mut(&sale).unwrap();
        one.state = "paid";
        one.backs = vec![(uuid(), "40.50", false)];
        one.back_at = "2099-01-01T12:00:00.000Z";
    }
    assert!(reads(HOLDER).is_empty());
    assert!(reads(OTHER).is_empty());
    assert!(home().is_empty());
}

// Catches: dollars paid with a code that go back on a manager's word, without the owner's wallet.
#[test]
fn a_manager_only_asks_for_dollars_that_came_with_a_code() {
    let Some((k, sales, _bank)) = kit() else {
        return;
    };
    ask(&k, HOLDER, "tillShop", &[("name", "Corner")]).ok();
    let ayu = uuid();
    let hire = [("id", &*ayu), ("name", "Ayu"), ("pin", "482913")];
    ask(&k, HOLDER, "tillHire", &hire).ok();
    let role = [("id", &*ayu), ("role", "manager")];
    ask(&k, HOLDER, "tillRole", &role).ok();
    let most = [("one", "2000"), ("day", "5000")];
    ask(&k, HOLDER, "tillLimits", &most).ok();
    let enter = [("staff", &*ayu), ("pin", "482913")];
    ask(&k, OTHER, "tillEnter", &enter).ok();
    let (sale, id) = (uuid(), uuid());
    sell(&k, HOLDER, &sale, "1500");
    sell(&k, HOLDER, &sale, "1500").ok();
    set(&sales, &sale, "paid");

    let said = ask(&k, OTHER, "tillSales", &[]).ok();
    assert_eq!(text(said.get("limits").unwrap(), "one"), "2000");
    assert_eq!(list(&said, "sales").len(), 1);
    assert!(list(&said, "gives").is_empty());
    let back = [("id", &*id), ("sale", &*sale), ("minor", "500")];
    let with_hand = [back[0], back[1], back[2], ("staff", &*ayu)];
    assert_ne!(ask(&k, OTHER, "tillRefund", &with_hand).0, 200);
    for table in ["shop_refunds", "till_cash"] {
        let rows = format!("SELECT count(*) FROM bank.{table}");
        assert_eq!(count(&k, &rows), 0, "{table}");
    }
    // They ask, and it stands on the owner's Home at once, where only the owner can sign it.
    ask(&k, OTHER, "tillAsk", &back).ok();
    let home = |user: &str| {
        let who = principal_in(user, CUSTOMER, ONE);
        list(
            &call_as(&k, who, "bankPay.tillAsks", &Json::Null).ok(),
            "asks",
        )
        .len()
    };
    assert_eq!((home(HOLDER), home(OTHER)), (1, 0));
}

// Catches: a question on Home about a sale that the network took back, which nobody could answer.
#[test]
fn an_ask_goes_with_a_payment_that_the_network_took_back() {
    let Some((k, sales, _bank)) = kit() else {
        return;
    };
    ask(&k, HOLDER, "tillShop", &[("name", "Corner")]).ok();
    let made = uuid();
    let hire = [("id", &*made), ("name", "Made"), ("pin", "482913")];
    ask(&k, HOLDER, "tillHire", &hire).ok();
    let enter = [("staff", &*made), ("pin", "482913")];
    ask(&k, OTHER, "tillEnter", &enter).ok();
    let (sale, id) = (uuid(), uuid());
    sell(&k, OTHER, &sale, "4500");
    sell(&k, OTHER, &sale, "4500").ok();
    set(&sales, &sale, "received");
    let input = [("id", &*id), ("sale", &*sale), ("minor", "4050")];
    ask(&k, OTHER, "tillAsk", &input).ok();
    let asks = || list(&ask(&k, HOLDER, "tillSales", &[]).ok(), "asks").len();
    assert_eq!(asks(), 1);
    set(&sales, &sale, "open");
    assert_eq!(asks(), 0);
}

#[test]
fn nobody_reaches_the_shop_of_somebody_else() {
    let Some((k, _, _bank)) = kit() else { return };
    for user in [HOLDER, OTHER] {
        ask(&k, user, "tillShop", &[("name", "Corner")]).ok();
    }
    let id = uuid();
    // The first answer gets lost.
    sell(&k, HOLDER, &id, "450");
    let code = text(&sell(&k, HOLDER, &id, "450").ok(), "code");
    assert!(code.starts_with("code_"));
    assert_ne!(ask(&k, OTHER, "tillVoid", &[("id", &id)]).0, 200);
    assert!(list(&ask(&k, OTHER, "tillSales", &[]).ok(), "sales").is_empty());
}
