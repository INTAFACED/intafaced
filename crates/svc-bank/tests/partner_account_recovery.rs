#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use crate::support;

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use svc_bank::door::{self, BankDoor, DoorConfig, ServiceAuth};
use svc_bank::errors::Refusal;
use svc_bank::partner::refuse;
use svc_bank::partner_account::Wiring;
use svc_bank::partner_account::recovery::identity::{
    Estate, IdentityRecovery, Unconfigured, Verdict,
};
use svc_bank::partner_account::recovery::{self, recovery_claim_id, recovery_claim_message};

use support::TestDb;
use svc_bank::partner_account::ledger::AccountRef;
use svc_bank::partner_account::ledger::Balance;
use svc_bank::partner_account::ledger::Ledger;

const SECRET: &str = "a-bank-recovery-claims-edge-secret-long-0";
const OWNER: &str = "71111111-1111-4111-8111-111111111111";
const HEIR: &str = "72222222-2222-4222-8222-222222222222";
const STRANGER: &str = "73333333-3333-4333-8333-333333333333";
const NOTICE: &str = "74444444-4444-4444-8444-444444444444";
const OTHER_NOTICE: &str = "76666666-6666-4666-8666-666666666666";
const SUB: &str = "78888888-8888-4888-8888-888888888888";
const SIGNATURES: &str = r#"[{"publicKey":{"kty":"EC","crv":"P-256","x":"f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU","y":"x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0"},"signature":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}]"#;

fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

#[derive(Default)]
struct BookState {
    accounts: BTreeMap<String, (AccountRef, Amount)>,
}

#[derive(Clone, Default)]
struct Book(Arc<Mutex<BookState>>);

fn account(
    owner_type: &str,
    owner_id: &str,
    asset: &str,
    kind: &str,
    purpose: Option<&str>,
) -> AccountRef {
    AccountRef {
        owner_type: owner_type.into(),
        owner_id: owner_id.into(),
        asset_id: asset.into(),
        kind: kind.into(),
        purpose: purpose.map(str::to_owned),
    }
}

fn user(owner: &str, asset: &str) -> AccountRef {
    account("user", owner, asset, "available", None)
}

fn pot_account(pot: &str, asset: &str) -> AccountRef {
    account("subaccount", pot, asset, "available", None)
}

impl BookState {
    fn add(&mut self, a: &AccountRef, n: Amount) {
        let row = self
            .accounts
            .entry(a.key())
            .or_insert_with(|| (a.clone(), Amount::ZERO));
        row.1 += n;
    }
    fn balance(&self, a: &AccountRef) -> Amount {
        self.accounts.get(&a.key()).map_or(Amount::ZERO, |r| r.1)
    }
    fn shift(&mut self, from: &AccountRef, to: &AccountRef, n: Amount) {
        self.add(from, -n);
        self.add(to, n);
    }
}

impl Book {
    fn fund(&self, owner: &str, asset: &str, amount: &str) {
        self.0.lock().unwrap().add(&user(owner, asset), amt(amount));
    }
    fn shift(&self, from: &AccountRef, to: &AccountRef, amount: &str) {
        self.0.lock().unwrap().shift(from, to, amt(amount));
    }
    fn bal(&self, a: &AccountRef) -> String {
        format_amount(self.0.lock().unwrap().balance(a))
    }
}

impl Ledger for Book {
    fn balances(&self, owner_type: &str, owner_id: &str) -> Result<Vec<Balance>, String> {
        Ok(self
            .0
            .lock()
            .unwrap()
            .accounts
            .values()
            .filter(|(a, _)| a.owner_type == owner_type && a.owner_id == owner_id)
            .map(|(a, n)| Balance {
                account: a.clone(),
                amount: *n,
            })
            .collect())
    }
}

#[derive(Clone)]
enum Answer {
    Ok(String),
    Refused(&'static str),
    Down,
}

#[derive(Clone)]
struct Identity {
    estates: BTreeMap<String, Vec<Estate>>,
    answer: Arc<Mutex<Answer>>,
    asked: Arc<Mutex<Vec<Json>>>,
}

fn estate(notice: &str) -> Estate {
    Estate {
        user_id: OWNER.into(),
        handle: "owner_test".into(),
        notice_id: notice.into(),
        threshold: 1,
        live_keys: 1,
    }
}

impl Identity {
    fn new(estates: &[(&str, &str)]) -> Identity {
        let mut map: BTreeMap<String, Vec<Estate>> = BTreeMap::new();
        for (heir, notice) in estates {
            map.entry((*heir).into()).or_default().push(estate(notice));
        }
        Identity {
            estates: map,
            answer: Arc::new(Mutex::new(Answer::Ok(NOTICE.into()))),
            asked: Arc::new(Mutex::new(Vec::new())),
        }
    }
    fn answer(&self, a: Answer) {
        *self.answer.lock().unwrap() = a;
    }
}

fn down() -> Refusal {
    refuse(
        "bank.recovery_unavailable",
        "Recovery claims could not be checked: identity answered 503",
    )
}

impl IdentityRecovery for Identity {
    fn estates(&self, heir: &str) -> Result<Vec<Estate>, Refusal> {
        if matches!(*self.answer.lock().unwrap(), Answer::Down) {
            return Err(down());
        }
        Ok(self.estates.get(heir).cloned().unwrap_or_default())
    }

    fn verify(&self, request: &Json) -> Result<Verdict, Refusal> {
        self.asked.lock().unwrap().push(request.clone());
        match self.answer.lock().unwrap().clone() {
            Answer::Ok(notice) => Ok(Verdict::Ok { notice_id: notice }),
            Answer::Refused(code) => Ok(Verdict::Refused { code: code.into() }),
            Answer::Down => Err(down()),
        }
    }
}

fn env() -> BTreeMap<String, String> {
    [("APP_ENV", "test"), ("NODE_ENV", "test")]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect()
}

fn door_with(db: &TestDb, identity: Box<dyn IdentityRecovery>, ledger: &Book) -> BankDoor {
    let mut wiring = Wiring::from_env(&env()).unwrap();
    wiring.recovery = recovery::Wiring {
        identity,
        ledger: Box::new(ledger.clone()),
    };
    BankDoor::new(DoorConfig {
        edge_secret: SECRET.to_owned(),
        services: ServiceAuth {
            secret: None,
            keys: None,
            trpc_bind: BodyBind::AcceptBoth,
        },
        env: env(),
        now: door::system_now,
        store: db.store(),
    })
    .unwrap()
    .with_partner_account(wiring)
}

struct Mount {
    door: BankDoor,
    identity: Identity,
    ledger: Book,
}

fn mount(db: &TestDb, estates: &[(&str, &str)]) -> Mount {
    let identity = Identity::new(estates);
    let ledger = Book::default();
    Mount {
        door: door_with(db, Box::new(identity.clone()), &ledger),
        identity,
        ledger,
    }
}

fn principal(user: &str, scopes: &[&str], extra: &[(&str, &str)]) -> Vec<(String, String)> {
    let mut fields = vec![
        ("sub".to_owned(), Json::str(user)),
        (
            "scopes".to_owned(),
            Json::Array(scopes.iter().map(|s| Json::str(*s)).collect()),
        ),
        ("tier".to_owned(), Json::str("full")),
        ("mfa".to_owned(), Json::Bool(true)),
        (
            "sid".to_owned(),
            Json::str("77777777-7777-4777-8777-777777777777"),
        ),
        ("userId".to_owned(), Json::str(user)),
        (
            "expiresAt".to_owned(),
            Json::str("2099-01-01T00:00:00.000Z"),
        ),
    ];
    for (k, v) in extra {
        fields.push(((*k).to_owned(), Json::str(*v)));
    }
    let raw = Json::Object(fields).compact();
    let sig = edge::sign(&raw, SECRET, "DE").unwrap();
    vec![
        ("x-intafaced-principal".to_owned(), raw),
        ("x-intafaced-principal-sig".to_owned(), sig),
        ("x-intafaced-region".to_owned(), "DE".to_owned()),
    ]
}

const PERSON: &[&str] = &["bank:read", "bank:write"];

fn call(
    b: &BankDoor,
    method: &str,
    path: &str,
    body: &str,
    mut headers: Vec<(String, String)>,
) -> (u16, Json) {
    if !body.is_empty() {
        headers.push(("content-type".to_owned(), "application/json".to_owned()));
    }
    let res = b.handle_from(
        &Request {
            method,
            url: &format!("/trpc/{path}"),
            headers: &headers,
            body,
        },
        "req-recovery-claims",
        "127.0.0.1",
    );
    (res.status, json::parse(&res.body).unwrap())
}

fn estates_as(b: &BankDoor, headers: Vec<(String, String)>) -> (u16, Json) {
    call(b, "GET", "recovery.estates", "", headers)
}

fn estates(b: &BankDoor, who: &str) -> Json {
    data(estates_as(b, principal(who, PERSON, &[])))
}

fn open_as(b: &BankDoor, who: &str, owner: &str) -> (u16, Json) {
    call(
        b,
        "POST",
        "recovery.claims.open",
        &format!(r#"{{"ownerUserId":"{owner}"}}"#),
        principal(who, PERSON, &[]),
    )
}

fn execute_as(b: &BankDoor, who: &str, claim: &str) -> (u16, Json) {
    call(
        b,
        "POST",
        "recovery.claims.execute",
        &format!(r#"{{"claimId":"{claim}","signatures":{SIGNATURES}}}"#),
        principal(who, PERSON, &[]),
    )
}

fn data(answer: (u16, Json)) -> Json {
    assert_eq!(answer.0, 200, "{}", answer.1.compact());
    answer
        .1
        .get("result")
        .and_then(|r| r.get("data"))
        .cloned()
        .unwrap()
}

fn refused(answer: &(u16, Json)) -> (String, String) {
    let d = answer
        .1
        .get("error")
        .and_then(|e| e.get("data"))
        .cloned()
        .unwrap_or(Json::Null);
    let text = |v: Option<&Json>| match v {
        Some(Json::String(s)) => s.clone(),
        _ => String::new(),
    };
    (
        text(d.get("cause").and_then(|c| c.get("code"))),
        text(d.get("code")),
    )
}

fn pair(code: &str, trpc: &str) -> (String, String) {
    (code.to_owned(), trpc.to_owned())
}

fn field(v: &Json, key: &str) -> Json {
    v.get(key).cloned().unwrap_or(Json::Null)
}

fn text(v: &Json, key: &str) -> String {
    match v.get(key) {
        Some(Json::String(s)) => s.clone(),
        other => panic!("{key} is not text: {other:?}"),
    }
}

fn list(v: &Json, key: &str) -> Vec<Json> {
    match v.get(key) {
        Some(Json::Array(a)) => a.clone(),
        other => panic!("{key} is not a list: {other:?}"),
    }
}

fn rows(items: &[Json], keys: &[&str]) -> Vec<String> {
    items
        .iter()
        .map(|r| Json::Array(keys.iter().map(|k| field(r, k)).collect()).compact())
        .collect()
}

fn sorted(mut v: Vec<String>) -> Vec<String> {
    v.sort();
    v
}

fn named_pot(db: &TestDb, book: &Book, owner: &str, name: &str, amount: &str) -> String {
    let mut c = db.client();
    c.execute(
        "INSERT INTO bank.spaces (user_id, asset_id, kind, name) VALUES ($1, 'USDT', 'primary', 'Main') ON CONFLICT DO NOTHING",
        &[&owner],
    )
    .unwrap();
    let id: String = c
        .query_one(
            "INSERT INTO bank.spaces (user_id, asset_id, kind, name) VALUES ($1, 'USDT', 'named', $2) RETURNING id::text",
            &[&owner, &name],
        )
        .unwrap()
        .get(0);
    book.shift(&user(owner, "USDT"), &pot_account(&id, "USDT"), amount);
    id
}

fn count(db: &TestDb, sql: &str) -> i64 {
    db.count(sql)
}

fn db() -> Option<TestDb> {
    let db = TestDb::new_migrated()?;
    Some(db)
}

#[test]
fn lists_only_the_accounts_identity_names_for_the_caller_with_what_a_sweep_moves() {
    let Some(db) = db() else { return };
    let m = mount(&db, &[(HEIR, NOTICE)]);
    m.ledger.fund(OWNER, "USDT", "100");
    m.ledger.fund(OWNER, "BTC", "0.5");
    let pot = named_pot(&db, &m.ledger, OWNER, "TEST Holiday", "30");

    let listed = estates(&m.door, HEIR);
    let all = list(&listed, "estates");
    assert_eq!(all.len(), 1);
    let e = &all[0];
    assert_eq!(text(e, "userId"), OWNER);
    assert_eq!(text(e, "handle"), "owner_test");
    assert_eq!(field(e, "threshold"), Json::int(1));
    assert_eq!(field(e, "liveKeys"), Json::int(1));
    assert_eq!(field(e, "claim"), Json::Null);
    assert!(list(e, "blockers").is_empty());
    let sweepable = list(e, "sweepable");
    assert_eq!(
        sorted(rows(&sweepable, &["assetId", "spaceName", "amount"])),
        sorted(vec![
            r#"["BTC",null,"0.5"]"#.to_owned(),
            r#"["USDT",null,"70"]"#.to_owned(),
            r#"["USDT","TEST Holiday","30"]"#.to_owned(),
        ])
    );
    let space = sweepable
        .iter()
        .find(|a| field(a, "spaceId") != Json::Null)
        .unwrap();
    assert_eq!(text(space, "spaceId"), pot);
    assert!(list(&estates(&m.door, STRANGER), "estates").is_empty());
}

#[test]
fn refuses_an_api_key_a_sub_account_and_staff_and_refuses_when_identity_is_unset_or_down() {
    let Some(db) = db() else { return };
    let m = mount(&db, &[(HEIR, NOTICE)]);
    let key = estates_as(&m.door, principal(HEIR, PERSON, &[("kid", "key-1")]));
    assert_eq!(refused(&key), pair("bank.recovery_delegated", "FORBIDDEN"));
    let sub = call(
        &m.door,
        "POST",
        "recovery.claims.open",
        &format!(r#"{{"ownerUserId":"{OWNER}"}}"#),
        principal(HEIR, PERSON, &[("sub_account", SUB)]),
    );
    assert_eq!(refused(&sub), pair("bank.recovery_delegated", "FORBIDDEN"));
    for staff in ["admin:read", "support:ops", "market:ops", "campaigns:ops"] {
        let as_staff = estates_as(
            &m.door,
            principal(HEIR, &["bank:read", "bank:write", staff], &[]),
        );
        assert_eq!(
            refused(&as_staff),
            pair("bank.recovery_staff_forbidden", "FORBIDDEN"),
            "{staff}"
        );
    }
    m.identity.answer(Answer::Down);
    assert_eq!(
        refused(&estates_as(&m.door, principal(HEIR, PERSON, &[]))),
        pair("bank.recovery_unavailable", "SERVICE_UNAVAILABLE")
    );

    let unset = door_with(&db, Box::new(Unconfigured), &Book::default());
    assert_eq!(
        refused(&estates_as(&unset, principal(HEIR, PERSON, &[]))),
        pair("bank.recovery_unavailable", "SERVICE_UNAVAILABLE")
    );
}

#[test]
fn opens_one_claim_per_account_under_the_notice_and_gives_the_text_each_key_signs_an_account_not_listed_refuses()
 {
    let Some(db) = db() else { return };
    let m = mount(&db, &[(HEIR, NOTICE)]);
    let opened = data(open_as(&m.door, HEIR, OWNER));
    let claim = text(&opened, "claimId");
    assert_eq!(claim, recovery_claim_id(OWNER, NOTICE));
    assert_eq!(text(&opened, "status"), "open");
    assert_eq!(field(&opened, "round"), Json::int(0));
    assert_eq!(text(&opened, "ownerUserId"), OWNER);
    assert_eq!(text(&opened, "handle"), "owner_test");
    assert_eq!(field(&opened, "threshold"), Json::int(1));
    assert_eq!(field(&opened, "liveKeys"), Json::int(1));
    assert_eq!(
        text(&opened, "message"),
        recovery_claim_message(OWNER, HEIR, &claim)
    );
    assert_eq!(text(&data(open_as(&m.door, HEIR, OWNER)), "claimId"), claim);
    assert_eq!(
        text(
            &data(open_as(&m.door, HEIR, &OWNER.to_uppercase())),
            "claimId"
        ),
        claim
    );
    assert_eq!(
        refused(&open_as(&m.door, STRANGER, OWNER)),
        pair("bank.recovery_estate_not_found", "NOT_FOUND")
    );
    assert_eq!(
        refused(&execute_as(&m.door, STRANGER, &claim)),
        pair("bank.recovery_claim_not_found", "NOT_FOUND")
    );
    assert_eq!(
        count(&db, "SELECT count(*)::bigint FROM bank.recovery_claims"),
        1
    );
}

#[test]
fn opens_racing_their_own_retry_all_answer_the_one_claim_opens_racing_under_another_notice_are_refused()
 {
    let Some(db) = db() else { return };
    let m = mount(&db, &[(HEIR, NOTICE), (STRANGER, OTHER_NOTICE)]);
    let mut c = db.client();
    for _ in 0..20 {
        c.batch_execute("DELETE FROM bank.recovery_claims").unwrap();
        let same: Vec<(u16, Json)> = std::thread::scope(|s| {
            let runs: Vec<_> = (0..6)
                .map(|_| s.spawn(|| open_as(&m.door, HEIR, OWNER)))
                .collect();
            runs.into_iter().map(|r| r.join().unwrap()).collect()
        });
        for answer in same {
            assert_eq!(
                text(&data(answer), "claimId"),
                recovery_claim_id(OWNER, NOTICE)
            );
        }
        assert_eq!(
            count(&db, "SELECT count(*)::bigint FROM bank.recovery_claims"),
            1
        );
    }
    for _ in 0..20 {
        c.batch_execute("DELETE FROM bank.recovery_claims").unwrap();
        let rivals: Vec<(&str, (u16, Json))> = std::thread::scope(|s| {
            let runs: Vec<_> = (0..6)
                .map(|i| {
                    let who = if i % 2 == 0 { HEIR } else { STRANGER };
                    let door = &m.door;
                    (who, s.spawn(move || open_as(door, who, OWNER)))
                })
                .collect();
            runs.into_iter()
                .map(|(who, r)| (who, r.join().unwrap()))
                .collect()
        });
        let winner: String = c
            .query_one("SELECT heir_user_id FROM bank.recovery_claims", &[])
            .unwrap()
            .get(0);
        for (who, answer) in &rivals {
            if *who == winner {
                assert_eq!(answer.0, 200, "{}", answer.1.compact());
            } else {
                assert_eq!(
                    refused(answer),
                    pair("bank.recovery_claim_conflict", "CONFLICT")
                );
            }
        }
        assert_eq!(
            count(&db, "SELECT count(*)::bigint FROM bank.recovery_claims"),
            1
        );
    }
}

#[test]
fn identity_refusing_the_signatures_moves_nothing_and_names_identitys_code() {
    let Some(db) = db() else { return };
    let m = mount(&db, &[(HEIR, NOTICE)]);
    m.ledger.fund(OWNER, "USDT", "100");
    let claim = text(&data(open_as(&m.door, HEIR, OWNER)), "claimId");
    m.identity
        .answer(Answer::Refused("identity.recovery_signatures_short"));
    let err = execute_as(&m.door, HEIR, &claim);
    assert_eq!(
        refused(&err),
        pair("bank.recovery_claim_refused", "PRECONDITION_FAILED")
    );
    let message = text(err.1.get("error").unwrap(), "message");
    assert!(
        message.contains("identity.recovery_signatures_short"),
        "{message}"
    );
    let asked = m.identity.asked.lock().unwrap().clone();
    assert_eq!(asked.len(), 1);
    assert_eq!(text(&asked[0], "userId"), OWNER);
    assert_eq!(text(&asked[0], "heirUserId"), HEIR);
    assert_eq!(text(&asked[0], "claimId"), claim);
    assert_eq!(
        field(&asked[0], "signatures"),
        json::parse(SIGNATURES).unwrap()
    );

    m.identity
        .answer(Answer::Ok("79999999-9999-4999-8999-999999999999".into()));
    assert_eq!(
        refused(&execute_as(&m.door, HEIR, &claim)),
        pair("bank.recovery_claim_refused", "PRECONDITION_FAILED")
    );
    assert_eq!(m.ledger.bal(&user(OWNER, "USDT")), "100");
    assert_eq!(m.ledger.bal(&user(HEIR, "USDT")), "0");
    assert_eq!(
        count(&db, "SELECT count(*)::bigint FROM bank.recovery_sweeps"),
        0
    );
}

#[test]
fn a_claim_moves_no_customer_money_its_row_says_so_and_it_stays_open() {
    let Some(db) = db() else { return };
    let m = mount(&db, &[(HEIR, NOTICE)]);
    m.ledger.fund(OWNER, "USDT", "100");
    let claim = text(&data(open_as(&m.door, HEIR, OWNER)), "claimId");
    let done = data(execute_as(&m.door, HEIR, &claim));
    assert_eq!(
        rows(&list(&done, "sweeps"), &["status", "refusalCode"]),
        [r#"["refused","ledger.custody_layer_off"]"#]
    );
    let c = field(&done, "claim");
    assert_eq!(text(&c, "status"), "open");
    assert_eq!(field(&c, "round"), Json::int(1));
    assert_eq!(field(&c, "executedAt"), Json::Null);
    let again = data(execute_as(&m.door, HEIR, &claim));
    assert_eq!(field(&again, "round"), Json::int(1));
    assert_eq!(m.ledger.bal(&user(OWNER, "USDT")), "100");
}

#[test]
fn the_door_built_from_the_environment_moves_nothing_until_a_ledger_is_wired() {
    let Some(db) = db() else { return };
    let identity = Identity::new(&[(HEIR, NOTICE)]);
    let mut wiring = Wiring::from_env(&env()).unwrap();
    wiring.recovery.identity = Box::new(identity);
    let b = BankDoor::new(DoorConfig {
        edge_secret: SECRET.to_owned(),
        services: ServiceAuth {
            secret: None,
            keys: None,
            trpc_bind: BodyBind::AcceptBoth,
        },
        env: env(),
        now: door::system_now,
        store: db.store(),
    })
    .unwrap()
    .with_partner_account(wiring);
    let claim = text(&data(open_as(&b, HEIR, OWNER)), "claimId");
    let answer = execute_as(&b, HEIR, &claim);
    assert_eq!(answer.0, 500, "{}", answer.1.compact());
    let message = text(answer.1.get("error").unwrap(), "message");
    assert!(message.starts_with("Bank operation failed"), "{message}");
    assert_eq!(
        count(&db, "SELECT count(*)::bigint FROM bank.recovery_sweeps"),
        0
    );
    let status: String = db
        .client()
        .query_one("SELECT status FROM bank.recovery_claims", &[])
        .unwrap()
        .get(0);
    assert_eq!(status, "open");
}
