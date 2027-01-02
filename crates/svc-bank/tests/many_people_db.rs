//! Many people use every way out of the bank at the same time, while the bank's own timers run. Everybody gets an answer by a set time,
//! nothing moves twice, and every dollar is where its owner expects it.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    reason = "a test: a failure is the point"
)]
use crate::bank_orders_db::PretendBank;
use crate::card_ops_kit::{
    CUSTOMER, CardAsk, HOLDER, Kit, OTHER, Opts, amt, authorize, call, capture, issue, text, uuid,
    with_settings,
};
use hmac::{Hmac, Mac};
use service_kit::{json::Json, money::format_amount, server::Request};
use sha2::Sha256;
use std::{
    collections::BTreeMap,
    sync::{
        Arc, Barrier,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    time::{Duration, Instant},
};
use svc_bank::{
    automations::{
        self, Wiring as AutomationsWiring,
        auto_invest::Wiring as AutoInvest,
        pay_yourself::{
            self,
            realised::{Read, RealisedSource},
        },
    },
    door::system_now,
    errors::Refusal,
    spaces::space,
    transfers::{Settings, Wiring as Transfers, ports::MemoryIdentity, schedules},
};

const ANA: &str = "31111111-1111-4111-8111-111111111111";
const BEN: &str = "32222222-2222-4222-8222-222222222222";
const EVA: &str = "33333333-3333-4333-8333-333333333333";
/// They only receive, so nobody's own sum depends on somebody else's pace.
const SAVER: &str = "34444444-4444-4444-8444-444444444444";
const PEOPLE: [&str; 5] = [HOLDER, OTHER, ANA, BEN, EVA];
const ROUNDS: usize = 3;
const DAY: i64 = 86_400_000;
/// Nobody waits longer than this for one answer. Far above what it takes, because the machine that checks this is shared.
const ANSWER_BY: Duration = Duration::from_secs(30);

/// Every file that takes money from Spending, and who does it here. A new one is missing here until it stands in the crowd too.
const WAYS: [(&str, &str); 10] = [
    ("automations/auto_invest/service.rs", "round up"),
    ("automations/bank/incoming.rs", "timer: bank"),
    ("automations/bank/orders.rs", "bank payment"),
    // It only comes in, and holds no connection while it asks: the same timer takes it on.
    ("automations/bank/refund.rs", "timer: bank"),
    // It needs a chain that answers. It holds no connection while it asks for another: `whoever_holds_a_connection_never_waits_for_another`.
    (
        "automations/own_moves/mod.rs",
        "to the own wallet, not here",
    ),
    ("automations/pay_yourself/bills.rs", "bill"),
    ("cards/reads.rs", "card"),
    ("partner/router.rs", "spend"),
    ("transfers/moves.rs", "send"),
    ("transfers/schedules.rs", "timer: schedules"),
];

fn object(fields: Vec<(&str, Json)>) -> Json {
    Json::Object(
        fields
            .into_iter()
            .map(|(name, value)| (name.to_owned(), value))
            .collect(),
    )
}

/// Bills are on, and nobody asks here what trading brought in.
struct BillsOn;
impl RealisedSource for BillsOn {
    fn weekly_enabled(&self) -> bool {
        true
    }
    fn realised(
        &self,
        _user_id: &str,
        _asset: &str,
        _since: service_kit::time::Instant,
        _until: Option<service_kit::time::Instant>,
    ) -> Result<Read, Refusal> {
        Ok(Read::Unread("bank.realised_unread".to_owned()))
    }
}

struct Crowd {
    k: Kit,
    /// Signs what the card firm says.
    firm: [u8; 32],
    payee: BTreeMap<&'static str, String>,
    cards: BTreeMap<&'static str, String>,
    own_cards: BTreeMap<&'static str, String>,
    spaces: BTreeMap<&'static str, String>,
    /// It answers as long as this lives.
    _bank: PretendBank,
}

impl Crowd {
    fn ask_the_card(&self, user: &str, id: &str, minor: &str) -> String {
        let at = system_now().0;
        let card = &self.cards[user];
        let body = format!(
            r#"{{"is":"ask","id":"{id}","card":"{card}","minor":"{minor}","currency":"USD","shop":{{"name":"Cafe","category":"5812","country":"GB","online":true}},"at":{at},"answerBy":{},"ask":"{id}","last":false}}"#,
            at + 2_400
        );
        let t = at / 1000;
        let mut mac = Hmac::<Sha256>::new_from_slice(&self.firm).unwrap();
        mac.update(format!("{t}.{body}").as_bytes());
        let signature = format!("t={t},v1={:x}", mac.finalize().into_bytes());
        self.k
            .door
            .handle_from(
                &Request {
                    url: "/test-issuer/notice",
                    method: "POST",
                    headers: &[("issuer-signature".into(), signature)],
                    body: &body,
                },
                "req-many",
                "127.0.0.1",
            )
            .body
    }

    /// One person's turn at one way out. What it answers when it went through.
    fn go(&self, way: &str, user: &'static str, previous: &mut Option<String>) -> String {
        let s = |v: &str| Json::str(v);
        let ask = |path: &str, fields: Vec<(&str, Json)>| {
            call(&self.k, user, CUSTOMER, path, &object(fields)).ok()
        };
        let id = uuid();
        match way {
            "card" => self.ask_the_card(user, &id, "300"),
            "bill" => text(
                &ask(
                    "payYourself.bill",
                    vec![
                        ("action", s("reserve")),
                        ("id", s(&id)),
                        // No two bills of one person have the same name and date.
                        ("name", Json::str(format!("Rent {id}"))),
                        ("amount", s("5")),
                        (
                            "dueAt",
                            Json::str(
                                service_kit::time::Instant((system_now().0 / DAY + 3) * DAY).iso(),
                            ),
                        ),
                    ],
                ),
                "stage",
            ),
            "send" => {
                ask(
                    "transfers.toUser",
                    vec![
                        ("transferId", s(&id)),
                        ("fromSpaceId", s(&self.spaces[user])),
                        ("toUserId", s(SAVER)),
                        ("amount", s("2")),
                    ],
                );
                "sent".to_owned()
            }
            "bank payment" => {
                let terms = Json::obj([("payee", s(&self.payee[user])), ("minor", s("1001"))]);
                let debit = text(
                    &call(&self.k, user, CUSTOMER, "bankPay.quote", &terms).ok(),
                    "debit",
                );
                assert_eq!(debit, "1252");
                let mut payment = vec![
                    ("id", s(&id)),
                    ("payee", s(&self.payee[user])),
                    ("minor", s("1001")),
                    ("currency", s("GBP")),
                    ("fee", s("0")),
                    ("debit", s(&debit)),
                    ("cadence", s("once")),
                    ("times", s("1")),
                    ("source", s("new")),
                    ("firstMs", Json::str(system_now().0.to_string())),
                ];
                // Each round deliberately sends the same amount again.
                if let Some(prior) = previous.as_ref() {
                    payment.push(("previousPayment", s(prior)));
                }
                let receipt = ask("bankPay.schedule", payment);
                *previous = Some(text(&receipt, "id"));
                text(&receipt, "stage")
            }
            "spend" => {
                ask(
                    "testPartner.spend",
                    vec![
                        ("spendId", s(&id)),
                        ("assetId", s("USDC")),
                        ("amount", s("1")),
                        ("kind", s("payment")),
                    ],
                );
                "spent".to_owned()
            }
            // $2.40 leaves by the card, and $0.60 goes into the pot.
            "round up" => {
                let card = &self.own_cards[user];
                let held = authorize(&self.k, card, &id, "2.4");
                assert_eq!(held.0, 200, "{}", held.1.compact());
                let taken = capture(&self.k, card, &id, "2.4");
                assert_eq!(taken.0, 200, "{}", taken.1.compact());
                "taken".to_owned()
            }
            "look" => {
                ask("payYourself.summary", Vec::new());
                ask(
                    "cards.partnerHeld",
                    vec![("cardId", s(&self.cards[user])), ("limit", Json::int(5))],
                );
                "seen".to_owned()
            }
            other => panic!("nobody goes {other}"),
        }
    }

    /// The bank's own work, as `main.rs` runs it on its timers.
    fn timers(&self) {
        let door = &self.k.door;
        door.run_bank_orders().unwrap();
        door.run_till_jobs().unwrap();
        door.automations_deps(door.now(), |d| {
            automations::pay_yourself::bills::run(d).unwrap();
            schedules::run_due(d.t, Some(50.0), 10).unwrap();
        });
    }
}

fn crowd() -> Option<Crowd> {
    let bank = PretendBank::start();
    let mut firm = [0u8; 32];
    getrandom::fill(&mut firm).unwrap();
    let mut settings = bank.settings();
    settings.insert("RAIL_ISSUER".into(), "stand-in".into());
    settings.insert(
        "RAIL_ISSUER_SECRET_FILE".into(),
        bank.keep("issuer", &firm).display().to_string(),
    );
    let everybody = [HOLDER, OTHER, ANA, BEN, EVA, SAVER];
    let mut k = with_settings(
        Opts {
            partner: Some(crate::support::partner_of(&everybody)),
            ..Opts::default()
        },
        settings,
    )?;
    let identity = || Box::<MemoryIdentity>::default();
    k.door = k
        .door
        .with_transfers(Transfers {
            recipients: identity(),
            lock: identity(),
            extras: identity(),
            approvals: Box::new(k.desk.clone()),
            bus: Box::new(k.bus.clone()),
            settings: Settings {
                scheduled_transfers: true,
                batch_size: Some(200),
                producer: "svc-bank".to_owned(),
                ..Settings::default()
            },
            ..Transfers::none()
        })
        .with_automations(AutomationsWiring {
            auto_invest: AutoInvest { enabled: true },
            pay_yourself: pay_yourself::Wiring {
                realised: Some(Box::new(BillsOn)),
                to_wallet: false,
            },
            ..AutomationsWiring::none()
        });
    let mut c = Crowd {
        k,
        firm,
        payee: BTreeMap::new(),
        cards: BTreeMap::new(),
        own_cards: BTreeMap::new(),
        spaces: BTreeMap::new(),
        _bank: bank,
    };
    let main_space = |c: &Crowd, user: &str, asset: &str| {
        space::with(&c.k.db.store(), |t| space::ensure_primary(t, user, asset))
            .unwrap()
            .id
    };
    main_space(&c, SAVER, "USDT");
    c.k.db
        .client()
        .execute(
            "INSERT INTO bank.personal_transfer_terms (asset_id, per_transfer_limit, daily_limit, fee) VALUES ('USDT', 1000, 1000, 0)",
            &[],
        )
        .unwrap();
    let card = |c: &Crowd, user, asset| {
        issue(
            &c.k,
            CardAsk {
                user: Some(user),
                asset: Some(asset),
                ..CardAsk::default()
            },
        )
    };
    for user in PEOPLE {
        for asset in ["USDC", "USDT"] {
            c.k.money().fund(user, None, asset, "500");
        }
        c.spaces.insert(user, main_space(&c, user, "USDT"));
        c.cards.insert(user, card(&c, user, "USDC"));
        c.own_cards.insert(user, card(&c, user, "USDT"));
        let pots = [uuid(), uuid()];
        for (pot, name) in pots.iter().zip(["Trip", "Spare change"]) {
            c.k.db
                .client()
                .execute(
                    "INSERT INTO bank.spaces (id, user_id, asset_id, kind, name) VALUES ($1::text::uuid, $2, 'USDT', 'named', $3)",
                    &[pot, &user, &name],
                )
                .unwrap();
        }
        let ask = |path: &str, fields: Vec<(&str, Json)>| {
            call(&c.k, user, CUSTOMER, path, &object(fields)).ok()
        };
        ask(
            "autoInvest.createRoundUp",
            vec![
                ("assetId", Json::str("USDT")),
                ("granularity", Json::str("1")),
                ("targetSpaceId", Json::str(&pots[1])),
            ],
        );
        ask(
            "transfers.schedule",
            vec![
                ("scheduleId", Json::str(uuid())),
                ("fromSpaceId", Json::str(&c.spaces[user])),
                ("toSpaceId", Json::str(&pots[0])),
                ("amount", Json::str("7")),
                ("cadence", Json::str("monthly")),
                (
                    "startsAt",
                    Json::str(service_kit::time::Instant(system_now().0 + 1500).iso()),
                ),
            ],
        );
        let payee = uuid();
        let saved = ask(
            "bankPay.save",
            vec![
                ("id", Json::str(&payee)),
                ("country", Json::str("GB")),
                ("name", Json::str("Test Return")),
                ("account", Json::str("00000002")),
                ("bank", Json::str("00-00-00")),
            ],
        );
        assert_eq!(text(&saved, "id"), payee);
        c.payee.insert(user, payee);
    }
    Some(c)
}

#[test]
fn many_people_on_every_way_out_are_all_answered_in_time() {
    let Some(c) = crowd() else { return };
    let c = Arc::new(c);
    let went = [
        ("card", "answered"),
        ("bill", "reserved"),
        ("send", "sent"),
        ("bank payment", "accepted"),
        ("spend", "spent"),
        ("round up", "taken"),
        ("look", "seen"),
    ];
    let start = Arc::new(Barrier::new(went.len() * PEOPLE.len()));
    let over = Arc::new(AtomicBool::new(false));
    let (say, answers) = mpsc::channel();
    let mut threads = Vec::new();
    for (way, _) in went {
        for user in PEOPLE {
            let (c, start, say) = (c.clone(), start.clone(), say.clone());
            threads.push(std::thread::spawn(move || {
                start.wait();
                let mut previous = None;
                for _ in 0..ROUNDS {
                    let asked = Instant::now();
                    let answer = c.go(way, user, &mut previous);
                    say.send((way, user, answer, asked.elapsed())).unwrap();
                }
            }));
        }
    }
    drop(say);
    let ticking = {
        let (c, over) = (c.clone(), over.clone());
        std::thread::spawn(move || {
            while !over.load(Ordering::SeqCst) {
                c.timers();
                std::thread::sleep(Duration::from_millis(50));
            }
        })
    };
    let mut slowest = Duration::ZERO;
    let mut paid: BTreeMap<&str, usize> = BTreeMap::new();
    for n in 0..went.len() * PEOPLE.len() * ROUNDS {
        let (way, user, mut answer, took) = answers
            .recv_timeout(ANSWER_BY)
            .unwrap_or_else(|_| panic!("after {n} answers nobody got another one"));
        if way == "card" {
            // The card firm waits two seconds. Whoever isn't answered by then hears no, and nothing is held.
            if answer == r#"{"approved":true}"# {
                *paid.entry(user).or_default() += 1;
            } else {
                assert_eq!(answer, r#"{"approved":false}"#);
            }
            "answered".clone_into(&mut answer);
        }
        assert_eq!(
            Some(answer.as_str()),
            went.iter().find(|(w, _)| *w == way).map(|(_, a)| *a),
            "{way}"
        );
        assert!(took < ANSWER_BY, "{way} took {took:?}");
        slowest = slowest.max(took);
    }
    for t in threads {
        t.join().unwrap();
    }
    over.store(true, Ordering::SeqCst);
    ticking.join().unwrap();
    println!("the slowest answer took {slowest:?}");
    // The transfer between the own pots that was due.
    std::thread::sleep(Duration::from_millis(1600));
    c.timers();

    // Every dollar left once: bill $5, bank payment $12.52, spend $1 and $3 for each purchase that got a yes, in USDC; send $2, card $2.40 with $0.60 set aside, and
    // the $7 of the month in USDT.
    let money = c.k.money();
    let after = |parts: &[(&str, usize)]| {
        let mut left = amt("500");
        for (each, times) in parts {
            for _ in 0..*times {
                left = left.checked_sub(amt(each)).unwrap();
            }
        }
        format_amount(left)
    };
    println!("purchases that got a yes: {paid:?}");
    assert!(!paid.is_empty());
    for user in PEOPLE {
        let purchases = paid.get(user).copied().unwrap_or(0);
        assert_eq!(
            money.holds(user, None, "USDC"),
            after(&[("18.52", ROUNDS), ("3", purchases)])
        );
        assert_eq!(
            money.holds(user, None, "USDT"),
            after(&[("5", ROUNDS), ("7", 1)])
        );
    }
    assert_eq!(money.holds(SAVER, None, "USDT"), "30");
    for asset in ["USDC", "USDT"] {
        assert_eq!(money.total(asset), "2500");
    }
    let keys = money.keys();
    let mut once = keys.clone();
    once.sort();
    once.dedup();
    assert_eq!(once.len(), keys.len());
}

/// The crowd is only as good as its list.
#[test]
fn every_way_out_of_spending_stands_in_the_crowd() {
    fn walk(dir: &std::path::Path, found: &mut Vec<String>) {
        let root = concat!(env!("CARGO_MANIFEST_DIR"), "/src");
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                walk(&path, found);
            } else if path.extension().is_some_and(|e| e == "rs") {
                let name = path
                    .strip_prefix(root)
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/");
                let text = std::fs::read_to_string(&path).unwrap();
                let live: String = text
                    .split("#[cfg(test)]")
                    .next()
                    .unwrap_or_default()
                    .split_whitespace()
                    .collect();
                let inside = ["partner/door.rs", "partner/custody.rs", "partner/mod.rs"];
                if !inside.contains(&name.as_str())
                    && [".move_(", ".card_step("].iter().any(|n| live.contains(n))
                {
                    found.push(name);
                }
            }
        }
    }
    let mut found = Vec::new();
    walk(
        std::path::Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/src")),
        &mut found,
    );
    found.sort();
    assert_eq!(found, WAYS.map(|(file, _)| file.to_owned()));
}

#[test]
fn a_freeze_during_the_last_purchase_check_answers_now_and_returns_the_hold() {
    use std::sync::{Mutex, atomic::AtomicUsize};
    use svc_bank::transfers::ports::{LockState, SecurityLock};
    struct Pause {
        reads: AtomicUsize,
        entered: mpsc::Sender<()>,
        resume: Mutex<mpsc::Receiver<()>>,
    }
    impl SecurityLock for Pause {
        fn read(&self, user: &str) -> Result<LockState, Refusal> {
            if user == HOLDER && self.reads.fetch_add(1, Ordering::SeqCst) == 1 {
                self.entered.send(()).unwrap();
                self.resume
                    .lock()
                    .unwrap()
                    .recv_timeout(Duration::from_secs(5))
                    .unwrap();
            }
            Ok(LockState::default())
        }
    }
    let Some(mut c) = crowd() else { return };
    let (entered, waiting) = mpsc::channel();
    let (continue_now, resume) = mpsc::channel();
    c.k.door = c.k.door.with_transfers(Transfers {
        lock: Box::new(Pause {
            reads: AtomicUsize::new(0),
            entered,
            resume: Mutex::new(resume),
        }),
        ..Transfers::none()
    });
    let amount = || c.k.money().holds(HOLDER, None, "USDC");
    let before = amount();
    std::thread::scope(|scope| {
        let purchase = scope.spawn(|| c.ask_the_card(HOLDER, "before-freeze", "300"));
        waiting.recv_timeout(Duration::from_secs(4)).unwrap();
        assert_ne!(amount(), before);
        let start = Instant::now();
        for person in [OTHER, HOLDER] {
            c.k.door
                .cards_deps(system_now(), |d| {
                    svc_bank::cards::core::set_status(d, &c.cards[person], "frozen", Some(person))
                })
                .unwrap();
        }
        let elapsed = start.elapsed();
        continue_now.send(()).unwrap();
        assert!(
            elapsed < Duration::from_millis(300),
            "freeze took {elapsed:?}"
        );
        assert_eq!(purchase.join().unwrap(), r#"{"approved":false}"#);
    });
    assert_eq!(amount(), before);
    assert_eq!(c.k.db.count("SELECT count(*) FROM bank.card_notices WHERE event_id='before-freeze' AND done AND hold=0 AND release=300"),1);
}
