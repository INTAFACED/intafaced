#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    reason = "a test: a failure is the point"
)]

use crate::support;

use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, Mutex};

use service_kit::approvals::{
    ConsumeError, ConsumeInput, Consumed, Facts, PrincipalBinding, random_uuid,
};
use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::money::{Amount, parse_amount};
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use service_kit::time::{Instant, js_date};
use svc_bank::door::{self, BankDoor, DoorConfig, Kind, ServiceAuth};
use svc_bank::earn::service::{self, DepositAsk, NewPool};
use svc_bank::earn::{self, Deps, Position};
use svc_bank::errors::Refusal;
use svc_bank::partner::TestPartner;
use svc_bank::partner::custody::{Freeze, FreezeReading};
use svc_bank::partner::router::Wiring as PartnerWiring;
use svc_bank::spaces::ports::{DirError, Directory, Lookup, Lookups};
use svc_bank::spaces::shared::Terms;
use svc_bank::spaces::space::{self, Rules};
use svc_bank::spaces::{Tables, Wiring as SpacesWiring};
use svc_bank::transfers::ports::{
    AccountOf, RecipientState, RecipientStatus, RecipientUnavailable,
};
use svc_bank::transfers::{Approvals, Wiring as TransfersWiring};

use support::{EmptyLedger, TestDb};

const SECRET: &str = "a-bank-earn-db-edge-secret-long-enough-ok";
const INTERNAL: &str = "a-bank-earn-db-internal-secret-long-enough";
const CUSTOMER: &str = "11111111-1111-4111-8111-111111111111";
const OPERATOR: &str = "77777777-7777-4777-8777-777777777777";
const APPROVER: &str = "88888888-8888-4888-8888-888888888888";
const PAYER: &str = "59999999-9999-4999-8999-999999999999";
const RW: &[&str] = &["bank:read", "bank:write"];
const DAY: i64 = 24 * 60 * 60 * 1000;
const HOUR: i64 = 60 * 60 * 1000;
const TERM_DAYS: i64 = 30;

fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

fn uuid() -> String {
    random_uuid().unwrap()
}

fn now() -> Instant {
    door::system_now()
}

fn at(iso: &str) -> Instant {
    js_date(iso).unwrap()
}

fn plus(t: Instant, ms: i64) -> Instant {
    Instant(t.0 + ms)
}

fn midnight(t: Instant) -> Instant {
    Instant(t.0.div_euclid(DAY) * DAY)
}

#[derive(Clone, Default)]
struct Accounts(Arc<Mutex<(BTreeMap<String, RecipientStatus>, bool)>>, bool);

impl Accounts {
    fn unwired() -> Accounts {
        Accounts(Arc::default(), true)
    }
}

impl RecipientState for Accounts {
    fn account_of(&self, user_id: &str) -> Result<Option<AccountOf>, RecipientUnavailable> {
        if self.1 {
            return Err(RecipientUnavailable {
                message: "identity is not wired".to_owned(),
                unset: true,
            });
        }
        let st = self.0.lock().unwrap();
        if st.1 {
            return Err(RecipientUnavailable {
                message: "identity is down".to_owned(),
                unset: false,
            });
        }
        Ok(Some(AccountOf {
            status: st
                .0
                .get(user_id)
                .copied()
                .unwrap_or(RecipientStatus::Active),
            kyc_tier: "full".to_owned(),
        }))
    }
}

#[derive(Clone, Default)]
struct Desk(Arc<Mutex<DeskState>>);

#[derive(Default)]
struct DeskState {
    issued: BTreeMap<String, (String, String)>,
    used: BTreeSet<String>,
    consumed: usize,
}

impl Approvals for Desk {
    fn consume(
        &self,
        input: &ConsumeInput<'_>,
        _principal: Option<PrincipalBinding<'_>>,
    ) -> Result<(Consumed, Facts), ConsumeError> {
        let mut st = self.0.lock().unwrap();
        let bound = st.issued.get(input.approval_id).cloned();
        let Some((action, hash)) = bound else {
            return Err(ConsumeError::Refused(
                "approval does not match these terms".to_owned(),
            ));
        };
        if hash != input.payload_hash
            || input.target_id != action
            || st.used.contains(input.approval_id)
        {
            return Err(ConsumeError::Refused(
                "approval does not match these terms".to_owned(),
            ));
        }
        st.used.insert(input.approval_id.to_owned());
        st.consumed += 1;
        Ok((
            Consumed {
                action_type: action.clone(),
                target_service: "svc-bank".to_owned(),
                target_id: action,
                status: "CONSUMED".to_owned(),
                requester_id: OPERATOR.to_owned(),
                approver_id: Some(APPROVER.to_owned()),
                approver_is_founder: Some(true),
                requester_is_founder: Some(true),
            },
            Facts {
                kind: None,
                expires_at: plus(now(), 60_000).iso(),
            },
        ))
    }
}

struct NoPeople;

impl Directory for NoPeople {
    fn handles_of(&self, _ids: &[String]) -> Result<BTreeMap<String, String>, DirError> {
        Ok(BTreeMap::new())
    }
    fn find_active(&self, _q: &Lookup) -> Result<Option<(String, String)>, DirError> {
        Ok(None)
    }
}

struct Open;

impl Freeze for Open {
    fn read(&self) -> Result<FreezeReading, String> {
        Ok(FreezeReading {
            posting_enabled: true,
            cause: None,
        })
    }
}

struct Owner {
    identity: bool,
}

fn owner() -> Owner {
    Owner { identity: true }
}

struct Bank {
    door: BankDoor,
    db: TestDb,
}

fn door_for(db: &TestDb, accounts: &Accounts, desk: &Desk, o: &Owner) -> BankDoor {
    let env: BTreeMap<String, String> = [("APP_ENV", "test"), ("NODE_ENV", "test")]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
    let mut transfers = TransfersWiring::none();
    transfers.recipients = if o.identity {
        Box::new(accounts.clone())
    } else {
        Box::new(Accounts::unwired())
    };
    transfers.approvals = Box::new(desk.clone());
    BankDoor::new(DoorConfig {
        edge_secret: SECRET.to_owned(),
        services: ServiceAuth {
            secret: Some(INTERNAL.to_owned()),
            keys: None,
            trpc_bind: BodyBind::AcceptBoth,
        },
        env,
        now: door::system_now,
        store: db.store(),
    })
    .unwrap()
    .with_partner(PartnerWiring {
        partner: Some(TestPartner::new().unwrap()),
        freeze: Box::new(Open),
        cash_legs: None,
        pay_in: None,
    })
    .with_spaces(SpacesWiring {
        ledger: Box::new(EmptyLedger),
        directory: Box::new(NoPeople),
        lookups: Lookups::default(),
        rules: Rules {
            space_limit: Some("10".to_owned()),
            unlock_wait_hours: Some("24".to_owned()),
        },
        terms: Terms {
            invite_minutes: None,
            people_cap: None,
            card_programme: ("card-sim".to_owned(), true),
        },
        tables: Tables { currencies: None },
    })
    .with_transfers(transfers)
    .with_earn(earn::Settings {
        native_asset_id: "IFC".to_owned(),
    })
}

fn bank_with(o: &Owner) -> Option<Bank> {
    let db = TestDb::new_migrated()?;
    let accounts = Accounts::default();
    let desk = Desk::default();
    let door = door_for(&db, &accounts, &desk, o);
    Some(Bank { door, db })
}

fn bank() -> Option<Bank> {
    bank_with(&owner())
}

impl Bank {
    fn sql(&self, q: &str) {
        self.db.client().execute(q, &[]).unwrap();
    }
    fn count(&self, q: &str) -> i64 {
        self.db.count(q)
    }
    fn rows(&self, q: &str) -> Vec<Vec<Option<String>>> {
        self.db
            .client()
            .query(q, &[])
            .unwrap()
            .iter()
            .map(|r| {
                (0..r.len())
                    .map(|i| r.get::<_, Option<String>>(i))
                    .collect()
            })
            .collect()
    }
    fn svc<T>(&self, at_: Option<Instant>, f: impl FnOnce(&Deps<'_>) -> T) -> T {
        self.door.earn_deps(at_.unwrap_or_else(now), f)
    }
    fn create(&self, kind: &str, name: &str, apr: i64, term: Option<i64>, min: &str) -> String {
        let id = uuid();
        self.svc(None, |d| {
            service::create_pool(
                d,
                &NewPool {
                    id: id.clone(),
                    asset_id: "USDT".to_owned(),
                    kind: kind.to_owned(),
                    name: name.to_owned(),
                    apr_bps: apr,
                    term_days: term,
                    min_deposit: amt(min),
                    unbonding_days: None,
                },
            )
        })
        .unwrap()
        .id
    }
    /// A saving as it stood when one could still be opened.
    fn saving(&self, pool: &str, user: &str, amount: &str, id: &str, opened: Instant) {
        self.db
            .client()
            .execute(
                "INSERT INTO bank.earn_positions \
                   (id, pool_id, user_id, asset_id, principal, opened_at, matures_at, status) \
                 SELECT $1::text::uuid, id, $3, asset_id, $4::text::numeric, $5::text::timestamptz, \
                        $5::text::timestamptz + make_interval(days => term_days), 'active' \
                   FROM bank.earn_pools WHERE id = $2::text::uuid",
                &[&id, &pool, &user, &amount, &opened.iso()],
            )
            .unwrap();
    }
    /// A day of interest as it was recorded once paid.
    fn paid_day(&self, pool: &str, date: &str, payouts: &[(&str, &str)]) {
        let plan = Json::Array(
            payouts
                .iter()
                .map(|(user, amount)| {
                    obj(&[("userId", Json::str(*user)), ("amount", Json::str(*amount))])
                })
                .collect(),
        );
        self.db
            .client()
            .execute(
                "INSERT INTO bank.interest_accruals \
                   (pool_id, accrual_date, rate_bps, paid_amount, recipients, planned_payouts, ledger_tx_id) \
                 VALUES ($1::text::uuid, $2::text::date, 3650, 1, 1, $3::text::jsonb, $4)",
                &[&pool, &date, &plan.compact(), &format!("tx-{date}")],
            )
            .unwrap();
    }
    fn deposit(&self, pool: &str, user: &str, amount: &str, position: &str) -> Refusal {
        self.svc(None, |d| {
            service::deposit(
                d,
                &DepositAsk {
                    pool_id: pool,
                    user_id: user,
                    amount: amt(amount),
                    position_id: position,
                },
            )
        })
        .unwrap_err()
    }
    fn withdraw(&self, id: &str, at_: Instant) -> Result<Position, Refusal> {
        self.svc(Some(at_), |d| service::withdraw(d, id, at_, false))
    }
    fn history(
        &self,
        user: &str,
        pool: &str,
        limit: Option<f64>,
        before: Option<&str>,
    ) -> Result<Json, Refusal> {
        space::with(&self.db.store(), |c| {
            service::interest_history(c, user, pool, limit, before)
        })
    }
}

fn code(r: &Refusal) -> String {
    match r {
        Refusal::Bank(e) => e.row.code.to_owned(),
        other => panic!("{other:?}"),
    }
}

fn person(user: &str, scopes: &[&str]) -> Vec<(String, String)> {
    let raw = Json::obj([
        ("sub", Json::str(user)),
        (
            "scopes",
            Json::Array(scopes.iter().map(|s| Json::str(*s)).collect()),
        ),
        ("tier", Json::str("full")),
        ("mfa", Json::Bool(true)),
        ("sid", Json::str("99999999-9999-4999-8999-999999999999")),
        ("userId", Json::str(user)),
        ("expiresAt", Json::str("2099-01-01T00:00:00.000Z")),
    ])
    .compact();
    let sig = edge::sign(&raw, SECRET, "DE").unwrap();
    vec![
        ("x-intafaced-principal".to_owned(), raw),
        ("x-intafaced-principal-sig".to_owned(), sig),
        ("x-intafaced-region".to_owned(), "DE".to_owned()),
    ]
}

fn encode(s: &str) -> String {
    s.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
                char::from(b).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

#[derive(Debug, Clone)]
struct Answer(u16, Json);

impl Answer {
    fn ok(&self) -> Json {
        assert_eq!(self.0, 200, "{}", self.1.compact());
        self.1
            .get("result")
            .and_then(|r| r.get("data"))
            .cloned()
            .unwrap_or(Json::Null)
    }
    fn data(&self, k: &str) -> Option<Json> {
        self.1
            .get("error")
            .and_then(|e| e.get("data"))
            .and_then(|d| d.get(k))
            .cloned()
    }
    fn trpc(&self) -> String {
        match self.data("code") {
            Some(Json::String(c)) => c,
            _ => "ok".to_owned(),
        }
    }
    fn cause(&self) -> String {
        match self.data("cause").and_then(|c| c.get("code").cloned()) {
            Some(Json::String(c)) => c,
            _ => panic!("no cause: {} {}", self.0, self.1.compact()),
        }
    }
    fn message(&self) -> String {
        match self.1.get("error").and_then(|e| e.get("message")) {
            Some(Json::String(m)) => m.clone(),
            _ => String::new(),
        }
    }
}

fn send(door: &BankDoor, path: &str, input: &str, mut headers: Vec<(String, String)>) -> Answer {
    let kind = door::call(path).map(|c| c.kind);
    let (method, url, body) = match kind {
        Some(Kind::Query) if input.is_empty() => ("GET", format!("/trpc/{path}"), String::new()),
        Some(Kind::Query) => (
            "GET",
            format!("/trpc/{path}?input={}", encode(input)),
            String::new(),
        ),
        _ => ("POST", format!("/trpc/{path}"), input.to_owned()),
    };
    headers.push(("content-type".to_owned(), "application/json".to_owned()));
    let res = door.handle_from(
        &Request {
            method,
            url: &url,
            headers: &headers,
            body: &body,
        },
        "req-earn-db",
        "127.0.0.1",
    );
    Answer(res.status, json::parse(&res.body).unwrap())
}

fn call(b: &Bank, user: &str, scopes: &[&str], path: &str, input: &Json) -> Answer {
    send(&b.door, path, &input.compact(), person(user, scopes))
}

fn s(j: &Json, key: &str) -> String {
    match j.get(key) {
        Some(Json::String(v)) => v.clone(),
        Some(Json::Null) | None => "null".to_owned(),
        Some(other) => other.compact(),
    }
}

fn arr(j: &Json) -> Vec<Json> {
    match j {
        Json::Array(a) => a.clone(),
        other => panic!("not a list: {}", other.compact()),
    }
}

fn obj(fields: &[(&str, Json)]) -> Json {
    Json::Object(
        fields
            .iter()
            .map(|(k, v)| ((*k).to_owned(), v.clone()))
            .collect(),
    )
}

fn door_deposit(b: &Bank, user: &str, pool: &str, position: &str, amount: &str) -> Answer {
    call(
        b,
        user,
        RW,
        "earn.deposit",
        &obj(&[
            ("poolId", Json::str(pool)),
            ("positionId", Json::str(position)),
            ("amount", Json::str(amount)),
        ]),
    )
}

fn positions(b: &Bank, user: &str, pool: Option<&str>) -> Vec<Json> {
    let mut f = vec![("limit", Json::int(10))];
    if let Some(p) = pool {
        f.push(("poolId", Json::str(p)));
    }
    arr(&call(b, user, RW, "earn.positions", &obj(&f)).ok())
}

fn withdraw_door(b: &Bank, user: &str, position: &str, unbond: Option<bool>) -> Answer {
    let mut f = vec![("positionId", Json::str(position))];
    if let Some(u) = unbond {
        f.push(("unbond", Json::Bool(u)));
    }
    call(b, user, RW, "earn.withdraw", &obj(&f))
}

#[derive(Clone)]
struct PoolTerms {
    pool_id: String,
    kind: &'static str,
    name: &'static str,
    apr: i64,
    term: Option<i64>,
    min: &'static str,
    unbonding: Option<i64>,
}

fn flexible() -> PoolTerms {
    PoolTerms {
        pool_id: uuid(),
        kind: "flexible",
        name: "TEST flexible",
        apr: 150,
        term: None,
        min: "10",
        unbonding: None,
    }
}

fn staking() -> PoolTerms {
    PoolTerms {
        name: "TEST staking",
        apr: 3650,
        unbonding: Some(7),
        ..flexible()
    }
}

fn new_pool(b: &Bank, t: &PoolTerms) {
    b.svc(None, |d| {
        service::create_pool(
            d,
            &NewPool {
                id: t.pool_id.clone(),
                asset_id: "USDT".to_owned(),
                kind: t.kind.to_owned(),
                name: t.name.to_owned(),
                apr_bps: t.apr,
                term_days: t.term,
                min_deposit: amt(t.min),
                unbonding_days: t.unbonding,
            },
        )
    })
    .unwrap();
}

#[test]
fn a_deposit_and_a_take_back_are_refused_and_leave_nothing_behind() {
    let Some(b) = bank() else { return };
    let pool = b.create("flexible", "TEST", 3650, None, "0");
    assert_eq!(
        code(&b.deposit(&pool, CUSTOMER, "1000", &uuid())),
        "bank.no_partner_bank"
    );
    let answer = door_deposit(&b, CUSTOMER, &pool, &uuid(), "10");
    assert_eq!(answer.cause(), "bank.no_partner_bank");
    assert_eq!(b.count("SELECT count(*) FROM bank.earn_positions"), 0);

    let id = uuid();
    b.saving(&pool, CUSTOMER, "1000", &id, plus(now(), -2 * DAY));
    assert_eq!(
        code(&b.withdraw(&id, now()).unwrap_err()),
        "bank.no_partner_bank"
    );
    assert_eq!(
        withdraw_door(&b, CUSTOMER, &id, None).cause(),
        "bank.no_partner_bank"
    );
    assert_eq!(
        b.rows(&format!(
            "SELECT status::text FROM bank.earn_positions WHERE id = '{id}'"
        )),
        vec![vec![Some("active".to_owned())]]
    );
}

#[test]
fn omit_position_id_refuses_bank_position_id_required() {
    let Some(b) = bank() else { return };
    let pool = b.create("flexible", "USDT flex", 3650, None, "0");
    let r = b.deposit(&pool, CUSTOMER, "1000", "");
    assert_eq!(code(&r), "bank.position_id_required");
}

#[test]
fn http_without_position_id_is_400() {
    let Some(b) = bank() else { return };
    let pool = b.create("flexible", "USDT flex", 3650, None, "0");
    let omitted = call(
        &b,
        CUSTOMER,
        RW,
        "earn.deposit",
        &obj(&[("poolId", Json::str(pool)), ("amount", Json::str("1000"))]),
    );
    assert_eq!(omitted.0, 400, "{}", omitted.1.compact());
}

#[test]
fn earn_pools_refuses_unset_page_size_never_invent_50() {
    let Some(b) = bank() else { return };
    let a = call(&b, CUSTOMER, RW, "earn.pools", &obj(&[]));
    assert_eq!(
        (a.trpc().as_str(), a.cause().as_str()),
        ("BAD_REQUEST", "bank.earn_pools_list_limit_unset")
    );
}

#[test]
fn earn_pools_refuses_by_name_when_no_yield_rate_is_configured() {
    let Some(b) = bank() else { return };
    let a = call(
        &b,
        CUSTOMER,
        RW,
        "earn.pools",
        &obj(&[("limit", Json::int(50))]),
    );
    assert_eq!(
        (a.trpc().as_str(), a.cause().as_str()),
        ("PRECONDITION_FAILED", "bank.earn_rate_unset")
    );
    let a = call(
        &b,
        CUSTOMER,
        RW,
        "earn.pools",
        &obj(&[("assetId", Json::str("USDT")), ("limit", Json::int(50))]),
    );
    assert_eq!(
        (a.trpc().as_str(), a.cause().as_str()),
        ("PRECONDITION_FAILED", "bank.earn_rate_unset")
    );
}

#[test]
fn a_deposit_under_the_minimum_is_refused_and_a_new_saving_waits_for_its_first_full_utc_day() {
    let Some(b) = bank() else { return };
    let pool = b.create("flexible", "TEST accrual", 3650, None, "10");
    assert_eq!(
        door_deposit(&b, CUSTOMER, &pool, &uuid(), "5").cause(),
        "bank.below_minimum"
    );
    assert!(positions(&b, CUSTOMER, Some(&pool)).is_empty());

    let id = uuid();
    b.saving(&pool, CUSTOMER, "1000", &id, now());
    let p = &positions(&b, CUSTOMER, Some(&pool))[0];
    assert_eq!((s(p, "id"), s(p, "accrual")), (id, "waiting".to_owned()));
    assert_eq!(
        s(p, "accruesFrom"),
        plus(midnight(at(&s(p, "openedAt"))), DAY).iso()
    );
}

#[test]
fn a_saving_opened_before_today_began_accrues_by_the_clock_alone() {
    let Some(b) = bank() else { return };
    let pool = b.create("flexible", "TEST accrual", 3650, None, "10");
    let yesterday = plus(now(), -DAY);
    b.saving(&pool, CUSTOMER, "20", &uuid(), yesterday);
    let p = &positions(&b, CUSTOMER, None)[0];
    assert_eq!(
        (s(p, "accrual"), s(p, "accruesFrom")),
        ("accruing".to_owned(), midnight(plus(yesterday, DAY)).iso())
    );
}

#[test]
fn a_closed_pool_still_reads_accruing_and_a_saving_whose_day_rounds_to_nothing_says_so() {
    let Some(b) = bank() else { return };
    let pool = b.create("flexible", "TEST accrual", 3650, None, "10");
    let dust = b.create("flexible", "TEST dust", 1, None, "0");
    let yesterday = plus(now(), -DAY);
    b.saving(&dust, CUSTOMER, "0.000000000000000001", &uuid(), yesterday);
    b.saving(&pool, CUSTOMER, "20", &uuid(), yesterday);
    b.sql(&format!(
        "UPDATE bank.earn_pools SET status = 'closed' WHERE id = '{pool}'"
    ));
    for (which, reads) in [(&dust, "below_unit"), (&pool, "accruing")] {
        let states: Vec<String> = positions(&b, CUSTOMER, Some(which))
            .iter()
            .map(|p| s(p, "accrual"))
            .collect();
        assert_eq!(states, vec![reads]);
    }
}

const OTHER: &str = "52222222-2222-4222-8222-222222222222";
const OPENED: &str = "2026-03-01T09:00:00.000Z";

fn dates(h: &Json) -> Vec<String> {
    arr(h.get("days").unwrap())
        .iter()
        .map(|d| s(d, "date"))
        .collect()
}

#[test]
fn interest_history_lists_each_paid_day_with_its_rate_and_payout_and_the_days_sum_to_the_total() {
    let Some(b) = bank() else { return };
    let pool = b.create("flexible", "Instant access TEST", 3650, None, "0");
    b.saving(&pool, CUSTOMER, "1000", &uuid(), at(OPENED));
    b.saving(&pool, OTHER, "500", &uuid(), at(OPENED));
    for date in ["2026-03-02", "2026-03-03", "2026-03-04"] {
        b.paid_day(&pool, date, &[(CUSTOMER, "1"), (OTHER, "0.5")]);
    }

    let h = b.history(CUSTOMER, &pool, Some(50.0), None).unwrap();
    assert_eq!(dates(&h), vec!["2026-03-04", "2026-03-03", "2026-03-02"]);
    for d in arr(h.get("days").unwrap()) {
        assert_eq!(
            (s(&d, "rateBps"), s(&d, "amount")),
            ("3650".to_owned(), "1".to_owned())
        );
        assert!(matches!(d.get("ledgerTxId"), Some(Json::String(_))));
    }
    assert_eq!(s(&h, "total"), "3");

    let theirs = b.history(OTHER, &pool, Some(50.0), None).unwrap();
    let amounts: Vec<String> = arr(theirs.get("days").unwrap())
        .iter()
        .map(|d| s(d, "amount"))
        .collect();
    assert_eq!(amounts, vec!["0.5", "0.5", "0.5"]);
    assert_eq!(s(&theirs, "total"), "1.5");

    let one = b.history(CUSTOMER, &pool, Some(1.0), None).unwrap();
    assert_eq!(
        (dates(&one), s(&one, "total")),
        (vec!["2026-03-04".to_owned()], "3".to_owned())
    );
    let older = b
        .history(CUSTOMER, &pool, Some(2.0), Some("2026-03-04"))
        .unwrap();
    assert_eq!(dates(&older), vec!["2026-03-03", "2026-03-02"]);
    assert!(
        dates(
            &b.history(CUSTOMER, &pool, Some(2.0), Some("2026-03-02"))
                .unwrap()
        )
        .is_empty()
    );
    assert_eq!(s(&h, "unitemisedDays"), "0");
}

#[test]
fn a_day_planned_but_not_yet_posted_is_not_shown_as_paid() {
    let Some(b) = bank() else { return };
    let pool = b.create("flexible", "Instant access TEST", 3650, None, "0");
    b.saving(&pool, CUSTOMER, "1000", &uuid(), at(OPENED));
    b.paid_day(&pool, "2026-03-02", &[(CUSTOMER, "1")]);
    b.sql(&format!(
        "INSERT INTO bank.interest_accruals (pool_id, accrual_date, rate_bps, paid_amount, recipients, planned_payouts) \
         VALUES ('{pool}', '2026-03-03', 3650, 0, 0, '[{{\"userId\":\"{CUSTOMER}\",\"amount\":\"1\"}}]'::jsonb)"
    ));
    let h = b.history(CUSTOMER, &pool, Some(50.0), None).unwrap();
    assert_eq!(
        (dates(&h), s(&h, "total")),
        (vec!["2026-03-02".to_owned()], "1".to_owned())
    );
}

#[test]
fn a_paid_day_with_no_stored_plan_is_counted_as_not_itemised_never_guessed_into_a_total() {
    let Some(b) = bank() else { return };
    let pool = b.create("flexible", "Instant access TEST", 3650, None, "0");
    b.saving(&pool, CUSTOMER, "1000", &uuid(), at(OPENED));
    b.paid_day(&pool, "2026-03-02", &[(CUSTOMER, "1")]);
    b.sql(&format!(
        "INSERT INTO bank.interest_accruals (pool_id, accrual_date, rate_bps, paid_amount, recipients, ledger_tx_id) \
         VALUES ('{pool}', '2026-02-01', 3650, 5, 3, 'tx-before-0032')"
    ));
    let h = b.history(CUSTOMER, &pool, Some(50.0), None).unwrap();
    assert_eq!(
        (dates(&h), s(&h, "total"), s(&h, "unitemisedDays")),
        (
            vec!["2026-03-02".to_owned()],
            "1".to_owned(),
            "1".to_owned()
        )
    );
}

#[test]
fn interest_history_refuses_a_blank_page_size_and_an_unknown_pool_and_someone_with_no_position_sees_no_days()
 {
    let Some(b) = bank() else { return };
    let pool = b.create("flexible", "Instant access TEST", 3650, None, "0");
    assert_eq!(
        code(&b.history(CUSTOMER, &pool, None, None).unwrap_err()),
        "bank.earn_interest_list_limit_unset"
    );
    assert_eq!(
        code(&b.history(CUSTOMER, &uuid(), Some(50.0), None).unwrap_err()),
        "bank.pool_not_found"
    );
    let h = b.history(CUSTOMER, &pool, Some(50.0), None).unwrap();
    assert_eq!(h.compact(), r#"{"days":[],"total":"0","unitemisedDays":0}"#);
}

#[test]
fn a_position_shows_the_rate_its_pool_had_recorded_when_it_opened_and_one_pools_positions_read_alone()
 {
    let Some(b) = bank() else { return };
    let t = PoolTerms {
        apr: 3650,
        min: "0",
        ..flexible()
    };
    new_pool(&b, &t);
    let other = PoolTerms {
        apr: 100,
        min: "0",
        ..flexible()
    };
    new_pool(&b, &other);
    let first = uuid();
    b.saving(&t.pool_id, CUSTOMER, "10", &first, now());
    b.sql(&format!(
        "INSERT INTO bank.earn_rate_changes (pool_id, rate_bps, effective_at, reason) \
         VALUES ('{}', 7300, now(), 'TEST rate rise')",
        t.pool_id
    ));
    let second = uuid();
    b.saving(&t.pool_id, CUSTOMER, "10", &second, plus(now(), 1000));
    let early = uuid();
    b.saving(&other.pool_id, CUSTOMER, "10", &early, plus(now(), -60_000));

    let mut mine: Vec<(String, String)> = positions(&b, CUSTOMER, Some(&t.pool_id))
        .iter()
        .map(|p| (s(p, "id"), s(p, "rateAtOpenBps")))
        .collect();
    mine.sort();
    let mut want = vec![(first, "3650".to_owned()), (second, "7300".to_owned())];
    want.sort();
    assert_eq!(mine, want);
    let all = positions(&b, CUSTOMER, None);
    assert_eq!(
        all.iter()
            .find(|p| s(p, "id") == early)
            .map(|p| s(p, "rateAtOpenBps")),
        Some("null".to_owned())
    );
    let theirs = call(
        &b,
        PAYER,
        &["bank:read"],
        "earn.positions",
        &obj(&[("limit", Json::int(10)), ("poolId", Json::str(t.pool_id))]),
    )
    .ok();
    assert!(arr(&theirs).is_empty());
}

#[test]
fn the_rate_table_is_append_only_an_edit_or_a_delete_raises() {
    let Some(b) = bank() else { return };
    let pool = b.create("flexible", "TEST frozen", 100, None, "0");
    let mut c = b.db.client();
    let edit = c
        .execute(
            &format!("UPDATE bank.earn_rate_changes SET rate_bps = 999 WHERE pool_id = '{pool}'"),
            &[],
        )
        .unwrap_err();
    assert!(format!("{edit:?}").contains("append-only"), "{edit:?}");
    let delete = c
        .execute(
            &format!("DELETE FROM bank.earn_rate_changes WHERE pool_id = '{pool}'"),
            &[],
        )
        .unwrap_err();
    assert!(format!("{delete:?}").contains("append-only"), "{delete:?}");
}

#[test]
fn a_saving_that_unbonds_asks_first_waits_out_its_days_and_nothing_pays_it_back_from_our_own_books()
{
    let Some(b) = bank() else { return };
    let t = staking();
    new_pool(&b, &t);
    let id = uuid();
    b.saving(&t.pool_id, CUSTOMER, "1000", &id, plus(now(), -3 * DAY));
    assert_eq!(
        withdraw_door(&b, CUSTOMER, &id, None).cause(),
        "bank.unbond_not_confirmed"
    );
    assert_eq!(
        s(&positions(&b, CUSTOMER, Some(&t.pool_id))[0], "staking"),
        "staked"
    );

    let asked = now();
    let unbonding = withdraw_door(&b, CUSTOMER, &id, Some(true)).ok();
    assert_eq!(s(&unbonding, "status"), "unbonding");
    let until = at(&s(&unbonding, "unbondsAt"));
    assert!((7 * DAY..=7 * DAY + HOUR).contains(&(until.0 - asked.0)));
    assert_eq!(withdraw_door(&b, CUSTOMER, &id, Some(true)).ok(), unbonding);
    assert_eq!(
        withdraw_door(&b, CUSTOMER, &id, None).cause(),
        "bank.position_unbonding"
    );

    b.sql(&format!(
        "UPDATE bank.earn_positions SET unbonding_started_at = unbonding_started_at - interval '7 days 1 minute', \
         unbonds_at = unbonds_at - interval '7 days 1 minute' WHERE id = '{id}'"
    ));
    assert_eq!(
        withdraw_door(&b, CUSTOMER, &id, None).cause(),
        "bank.no_partner_bank"
    );
    assert_eq!(
        b.rows(&format!(
            "SELECT status::text FROM bank.earn_positions WHERE id = '{id}'"
        )),
        vec![vec![Some("active".to_owned())]]
    );
}

#[test]
fn a_closed_pool_refuses_a_deposit_with_bank_pool_closed_and_nothing_changes() {
    let Some(b) = bank() else { return };
    let t = staking();
    new_pool(&b, &t);
    let held = uuid();
    b.saving(&t.pool_id, CUSTOMER, "100", &held, now());
    b.sql(&format!(
        "UPDATE bank.earn_pools SET status = 'closed' WHERE id = '{}'",
        t.pool_id
    ));
    assert_eq!(
        door_deposit(&b, CUSTOMER, &t.pool_id, &uuid(), "50").cause(),
        "bank.pool_closed"
    );
    let ids: Vec<String> = positions(&b, CUSTOMER, Some(&t.pool_id))
        .iter()
        .map(|p| s(p, "id"))
        .collect();
    assert_eq!(ids, vec![held]);
}

#[test]
fn a_fixed_term_saving_shows_its_lock_date_refuses_an_early_take_back_with_the_date() {
    let Some(b) = bank() else { return };
    let fixed = b.create("fixed", "TEST 30 days", 3650, Some(TERM_DAYS), "10");
    let id = uuid();
    b.saving(&fixed, CUSTOMER, "1000", &id, now());
    let opened = &positions(&b, CUSTOMER, Some(&fixed))[0];
    let matures = at(&s(opened, "maturesAt"));
    assert_eq!(
        (
            s(opened, "id"),
            s(opened, "autoRenew"),
            s(opened, "renewals")
        ),
        (id.clone(), "false".into(), "0".into())
    );
    assert_eq!(matures.0 - at(&s(opened, "openedAt")).0, TERM_DAYS * DAY);
    let early = withdraw_door(&b, CUSTOMER, &id, None);
    assert_eq!(early.cause(), "bank.position_locked");
    assert!(
        early.message().contains(&matures.iso()),
        "{}",
        early.message()
    );

    b.sql(&format!(
        "UPDATE bank.earn_positions SET opened_at = opened_at - interval '31 days', \
         matures_at = matures_at - interval '31 days' WHERE id = '{id}'"
    ));
    assert_eq!(
        withdraw_door(&b, CUSTOMER, &id, None).cause(),
        "bank.no_partner_bank"
    );
}

#[test]
fn a_supply_pause_refuses_earn_deposit_a_borrow_only_pause_does_not() {
    let Some(b) = bank() else { return };
    let pool = b.create("flexible", "TEST cash", 100, None, "0");
    b.sql(
        "INSERT INTO bank.asset_pauses (asset_id, borrow_paused, supply_paused, revision, reason, approved_by) \
         VALUES ('USDT', false, true, 1, 'TEST supply pause', 'TEST')",
    );
    assert_eq!(
        door_deposit(&b, CUSTOMER, &pool, &uuid(), "1").trpc(),
        "CONFLICT"
    );
    assert_eq!(b.count("SELECT count(*) FROM bank.earn_positions"), 0);

    b.sql(
        "UPDATE bank.asset_pauses SET borrow_paused = true, supply_paused = false, revision = 2 WHERE asset_id = 'USDT'",
    );
    assert_eq!(
        door_deposit(&b, CUSTOMER, &pool, &uuid(), "1").cause(),
        "bank.no_partner_bank"
    );
}
