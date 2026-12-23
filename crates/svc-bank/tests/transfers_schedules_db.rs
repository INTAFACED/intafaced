#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    reason = "a test: a failure is the point"
)]

use crate::support;

use std::cell::Cell;
use std::collections::BTreeMap;
use std::sync::Arc;

use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::money::{Amount, parse_amount};
use service_kit::s2s;
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use service_kit::time::{Instant, js_date};
use svc_bank::db::Store;
use svc_bank::door::{self, BankDoor, DoorConfig, Kind, ServiceAuth};
use svc_bank::partner::custody::{Freeze, FreezeReading};
use svc_bank::partner::router::Wiring as PartnerWiring;
use svc_bank::spaces::ports::{DirError, Directory, Lookup, Lookups};
use svc_bank::spaces::shared::Terms;
use svc_bank::spaces::space::{self, Rules};
use svc_bank::spaces::{Tables, Wiring as SpacesWiring};
use svc_bank::transfers::ports::{
    AccountOf, ExtraControls, Extras, HandleUnavailable, LockState, MemoryIdentity, PartyHandles,
    RecipientState, RecipientStatus, RecipientUnavailable, SecurityLock,
};
use svc_bank::transfers::{self, Settings, Wiring as TransfersWiring, schedules};

use support::{EmptyLedger, Money, TestDb};

const SECRET: &str = "a-bank-transfers-db-edge-secret-long-enough";
const INTERNAL: &str = "a-bank-transfers-db-internal-secret-long-enough";
const USER_A: &str = "11111111-1111-4111-8111-111111111111";
const USER_B: &str = "22222222-2222-4222-8222-222222222222";
const CARA: &str = "33333333-3333-4333-8333-333333333333";
const NO_SUCH_USER: &str = "99999999-0000-4000-8000-000000000000";
const DAY: i64 = 24 * 3_600_000;

thread_local! {
    static CLOCK: Cell<i64> = const { Cell::new(0) };
}

fn clock() -> Instant {
    let at = CLOCK.with(Cell::get);
    if at == 0 {
        door::system_now()
    } else {
        Instant(at)
    }
}

fn at(iso: &str) -> i64 {
    js_date(iso).unwrap().0
}

fn set_now(ms: i64) {
    CLOCK.with(|n| n.set(ms));
}

#[derive(Clone, Default)]
struct Identity(Arc<MemoryIdentity>);

impl RecipientState for Identity {
    fn account_of(&self, user_id: &str) -> Result<Option<AccountOf>, RecipientUnavailable> {
        self.0.account_of(user_id)
    }
}
impl SecurityLock for Identity {
    fn read(&self, user_id: &str) -> Result<LockState, svc_bank::errors::Refusal> {
        SecurityLock::read(&*self.0, user_id)
    }
}
impl PartyHandles for Identity {
    fn handle_of(&self, user_id: &str) -> Result<Option<String>, HandleUnavailable> {
        self.0.handle_of(user_id)
    }
}
impl ExtraControls for Identity {
    fn read(&self, user_id: &str) -> Result<Extras, svc_bank::errors::Refusal> {
        ExtraControls::read(&*self.0, user_id)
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

fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

#[derive(Clone)]
struct Owner {
    scheduled: bool,
    batch: Option<i64>,
}

impl Default for Owner {
    fn default() -> Owner {
        Owner {
            scheduled: true,
            batch: Some(200),
        }
    }
}

struct Bank {
    door: BankDoor,
    db: TestDb,
    identity: Identity,
    owner: Owner,
}

fn partner_wiring(held: &[&str]) -> PartnerWiring {
    PartnerWiring {
        partner: Some(support::partner_of(held)),
        freeze: Box::new(Open),
        cash_legs: None,
        pay_in: None,
    }
}

fn spaces_wiring() -> SpacesWiring {
    SpacesWiring {
        ledger: Box::new(EmptyLedger),
        directory: Box::new(NoPeople),
        lookups: Lookups::default(),
        rules: Rules {
            space_limit: Some("20".to_owned()),
            unlock_wait_hours: Some("24".to_owned()),
        },
        terms: Terms {
            invite_minutes: None,
            people_cap: None,
            card_programme: ("card-sim".to_owned(), true),
        },
        tables: Tables { currencies: None },
    }
}

fn transfers_wiring(identity: &Identity, o: &Owner) -> TransfersWiring {
    let mut w = TransfersWiring::none();
    w.recipients = Box::new(identity.clone());
    w.lock = Box::new(identity.clone());
    w.extras = Box::new(identity.clone());
    w.handles = Some(Box::new(identity.clone()));
    w.settings = Settings {
        scheduled_transfers: o.scheduled,
        batch_size: o.batch,
        ..Settings::default()
    };
    w
}

fn door_for(db: &TestDb, identity: &Identity, o: &Owner) -> BankDoor {
    let env: BTreeMap<String, String> = [("APP_ENV", "test"), ("NODE_ENV", "test")]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
    BankDoor::new(DoorConfig {
        edge_secret: SECRET.to_owned(),
        services: ServiceAuth {
            secret: Some(INTERNAL.to_owned()),
            keys: None,
            trpc_bind: BodyBind::AcceptBoth,
        },
        env,
        now: clock,
        store: db.store(),
    })
    .unwrap()
    .with_partner(partner_wiring(&[USER_A, USER_B, CARA]))
    .with_spaces(spaces_wiring())
    .with_transfers(transfers_wiring(identity, o))
}

fn bank_with(o: Owner) -> Option<Bank> {
    let db = TestDb::new_migrated()?;
    let identity = Identity::default();
    identity
        .0
        .set_status(NO_SUCH_USER, RecipientStatus::NotFound);
    let door = door_for(&db, &identity, &o);
    Some(Bank {
        door,
        db,
        identity,
        owner: o,
    })
}

fn bank() -> Option<Bank> {
    bank_with(Owner::default())
}

impl Bank {
    fn money(&self) -> Money<'_> {
        Money(self.door.partner().partner.as_ref().unwrap())
    }
    fn reopened(&self, o: Owner) -> BankDoor {
        door_for(&self.db, &self.identity, &o)
    }
    fn store(&self) -> Store {
        self.db.store()
    }
    fn sql(&self, q: &str) -> Result<u64, String> {
        self.db.client().execute(q, &[]).map_err(|e| {
            e.as_db_error()
                .and_then(|d| d.constraint().map(str::to_owned))
                .unwrap_or_else(|| e.to_string())
        })
    }
    fn status(&self, schedule: &str) -> String {
        self.db
            .client()
            .query_one(
                "SELECT status::text FROM bank.scheduled_transfers WHERE id = $1::text::uuid",
                &[&schedule],
            )
            .unwrap()
            .get(0)
    }
    fn count(&self, sql: &str) -> i64 {
        self.db.count(sql)
    }
}

fn person(user: &str) -> Vec<(String, String)> {
    let raw = Json::obj([
        ("sub", Json::str(user)),
        (
            "scopes",
            Json::Array(vec![Json::str("bank:read"), Json::str("bank:write")]),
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
    fn code(&self) -> String {
        let cause = self
            .1
            .get("error")
            .and_then(|e| e.get("data"))
            .and_then(|d| d.get("cause"))
            .and_then(|c| c.get("code"));
        match (self.0, cause) {
            (200, _) => "ok".to_owned(),
            (_, Some(Json::String(c))) => c.clone(),
            (status, _) => panic!("no refusal code: {status} {}", self.1.compact()),
        }
    }
    fn trpc(&self) -> String {
        match self
            .1
            .get("error")
            .and_then(|e| e.get("data"))
            .and_then(|d| d.get("code"))
        {
            Some(Json::String(c)) => c.clone(),
            _ => "ok".to_owned(),
        }
    }
    fn message(&self) -> String {
        match self.1.get("error").and_then(|e| e.get("message")) {
            Some(Json::String(m)) => m.clone(),
            _ => String::new(),
        }
    }
    fn wire_shape(&self) -> String {
        format!(
            "{} {} {} {}",
            self.0,
            self.trpc(),
            self.1
                .get("error")
                .and_then(|e| e.get("data"))
                .and_then(|d| d.get("cause"))
                .map_or("none".to_owned(), Json::compact),
            self.message()
        )
    }
}

fn send(
    door: &BankDoor,
    path: &str,
    input: Option<&str>,
    mut headers: Vec<(String, String)>,
) -> Answer {
    let kind = door::call(path).map(|c| c.kind);
    let (method, url, body) = match kind {
        Some(Kind::Query) => (
            "GET",
            match input {
                Some(i) => format!("/trpc/{path}?input={}", encode(i)),
                None => format!("/trpc/{path}"),
            },
            String::new(),
        ),
        _ => (
            "POST",
            format!("/trpc/{path}"),
            input.unwrap_or("").to_owned(),
        ),
    };
    if !body.is_empty() {
        headers.push(("content-type".to_owned(), "application/json".to_owned()));
    }
    let res = door.handle_from(
        &Request {
            method,
            url: &url,
            headers: &headers,
            body: &body,
        },
        "req-transfers-db",
        "127.0.0.1",
    );
    Answer(res.status, json::parse(&res.body).unwrap())
}

fn call(b: &Bank, user: &str, path: &str, input: &str) -> Answer {
    call_on(&b.door, user, path, input)
}

fn call_on(door: &BankDoor, user: &str, path: &str, input: &str) -> Answer {
    send(
        door,
        path,
        (!input.is_empty()).then_some(input),
        person(user),
    )
}

fn signed(service: &str, body: &str) -> Vec<(String, String)> {
    s2s::legacy_headers(service, INTERNAL, body, clock().0.div_euclid(1000)).unwrap()
}

fn run_at(b: &Bank, now: &str, limit: i64) -> Json {
    let partner = b.door.partner();
    let w = transfers_wiring(&b.identity, &b.owner);
    let store = b.store();
    let custody = partner.custody(&store);
    let d = transfers::Deps {
        store: &store,
        ledger: &EmptyLedger,
        custody: &custody,
        partner,
        w: &w,
        now: Instant(at(now)),
    };
    #[expect(clippy::cast_precision_loss, reason = "a small test limit")]
    schedules::run_due(&d, Some(limit as f64), 10)
        .unwrap()
        .json()
}

fn run_bounded(b: &Bank, now: &str, limit: f64, max_catch_up: i64) -> schedules::RunReport {
    run_with(b, b.door.partner(), now, limit, max_catch_up)
}

fn run_with(
    b: &Bank,
    partner: &PartnerWiring,
    now: &str,
    limit: f64,
    max_catch_up: i64,
) -> schedules::RunReport {
    let w = transfers_wiring(&b.identity, &b.owner);
    let store = b.store();
    let custody = partner.custody(&store);
    let d = transfers::Deps {
        store: &store,
        ledger: &EmptyLedger,
        custody: &custody,
        partner,
        w: &w,
        now: Instant(at(now)),
    };
    schedules::run_due(&d, Some(limit), max_catch_up).unwrap()
}

fn n(j: &Json, key: &str) -> i64 {
    match j.get(key) {
        Some(Json::Number(v)) => {
            service_kit::json::whole(*v).unwrap_or_else(|| panic!("{key}: {v} is not whole"))
        }
        other => panic!("{key}: {other:?} in {}", j.compact()),
    }
}

fn text(j: &Json, key: &str) -> String {
    match j.get(key) {
        Some(Json::String(s)) => s.clone(),
        Some(Json::Null) | None => "null".to_owned(),
        Some(other) => other.compact(),
    }
}

/// The partner's own id of the move an answer reports.
fn move_id(answer: &Json) -> String {
    text(answer.get("partnerMove").unwrap(), "id")
}

fn arr(j: &Json) -> Vec<Json> {
    match j {
        Json::Array(a) => a.clone(),
        other => panic!("not a list: {}", other.compact()),
    }
}

fn uuid() -> String {
    service_kit::approvals::random_uuid().unwrap()
}

fn primary(b: &Bank, user: &str, asset: &str) -> String {
    space::with(&b.store(), |c| space::ensure_primary(c, user, asset))
        .unwrap()
        .id
}

fn pot(b: &Bank, user: &str, asset: &str, name: &str) -> String {
    text(
        &call(
            b,
            user,
            "spaces.create",
            &format!(r#"{{"assetId":"{asset}","name":"{name}"}}"#),
        )
        .ok(),
        "id",
    )
}

fn lock_until(b: &Bank, space: &str, until: &str) {
    b.sql(&format!(
        "UPDATE bank.spaces SET locked_until = '{until}'::timestamptz WHERE id = '{space}'"
    ))
    .unwrap();
}

fn archive(b: &Bank, user: &str, space: &str) {
    call(
        b,
        user,
        "spaces.archive",
        &format!(r#"{{"spaceId":"{space}"}}"#),
    )
    .ok();
}

fn transfer(b: &Bank, user: &str, id: &str, from: &str, to: &str, amount: &str) -> Answer {
    call(
        b,
        user,
        "transfers.create",
        &format!(
            r#"{{"transferId":"{id}","fromSpaceId":"{from}","toSpaceId":"{to}","amount":"{amount}"}}"#
        ),
    )
}

struct Order<'a> {
    id: String,
    from: &'a str,
    to: &'a str,
    amount: &'a str,
    cadence: &'a str,
    starts: &'a str,
    ends: Option<&'a str>,
}

impl Order<'_> {
    fn input(&self) -> String {
        let ends = self
            .ends
            .map_or(String::new(), |e| format!(r#","endsAt":"{e}""#));
        format!(
            r#"{{"scheduleId":"{}","fromSpaceId":"{}","toSpaceId":"{}","amount":"{}","cadence":"{}","startsAt":"{}"{ends}}}"#,
            self.id, self.from, self.to, self.amount, self.cadence, self.starts
        )
    }
}

fn order<'a>(
    from: &'a str,
    to: &'a str,
    amount: &'a str,
    cadence: &'a str,
    starts: &'a str,
) -> Order<'a> {
    Order {
        id: uuid(),
        from,
        to,
        amount,
        cadence,
        starts,
        ends: None,
    }
}

fn schedule(b: &Bank, user: &str, o: &Order<'_>) -> Answer {
    call(b, user, "transfers.schedule", &o.input())
}

fn executions(b: &Bank, schedule: &str) -> Vec<Json> {
    b.db.client()
        .query(
            "SELECT occurrence, trim_scale(amount)::text, status::text, partner_move_id, rejection_code \
             FROM bank.transfer_executions WHERE schedule_id = $1::text::uuid ORDER BY occurrence",
            &[&schedule],
        )
        .unwrap()
        .iter()
        .map(|r| {
            let opt = |i: usize| r.get::<_, Option<String>>(i).map_or(Json::Null, Json::str);
            Json::obj([
                ("occurrence", Json::int(i64::from(r.get::<_, i32>(0)))),
                ("amount", Json::str(r.get::<_, String>(1))),
                ("status", Json::str(r.get::<_, String>(2))),
                ("partnerMoveId", opt(3)),
                ("rejectionCode", opt(4)),
            ])
        })
        .collect()
}

fn occurrences(b: &Bank, _user: &str, schedule: &str) -> Vec<i64> {
    executions(b, schedule)
        .iter()
        .map(|e| n(e, "occurrence"))
        .collect()
}

fn by_id(id: &str) -> String {
    format!(r#"{{"scheduleId":"{id}"}}"#)
}

fn pause(b: &Bank, id: &str) {
    b.sql(&format!(
        "UPDATE bank.scheduled_transfers SET status = 'paused' WHERE id = '{id}'"
    ))
    .unwrap();
}

fn cancel(b: &Bank, user: &str, id: &str) -> Answer {
    call(b, user, "transfers.cancel", &by_id(id))
}

fn listed(b: &Bank, user: &str, id: &str) -> Json {
    arr(&call(b, user, "transfers.listSchedules", r#"{"limit":50}"#).ok())
        .into_iter()
        .find(|s| text(s, "id") == id)
        .expect("the order is listed")
}

#[test]
fn moves_value_between_two_spaces_and_the_books_still_close() {
    let Some(b) = bank() else { return };
    let main = primary(&b, USER_A, "USDT");
    let rent = pot(&b, USER_A, "USDT", "Rent");
    b.money().fund(USER_A, None, "USDT", "1000");
    let moved = transfer(&b, USER_A, "transfer-rent-1", &main, &rent, "250").ok();
    assert_eq!(text(&moved, "amount"), "250");
    assert_eq!(text(&moved, "ledgerTxId"), "null");
    assert_eq!(b.money().available(USER_A), "750");
    assert_eq!(b.money().pot(&rent), "250");
    assert_eq!(b.money().total("USDT"), "1000");
}

#[test]
fn is_idempotent_on_the_transfer_id_a_retried_request_moves_value_once() {
    let Some(b) = bank() else { return };
    let main = primary(&b, USER_A, "USDT");
    let rent = pot(&b, USER_A, "USDT", "Rent");
    b.money().fund(USER_A, None, "USDT", "1000");
    let first = transfer(&b, USER_A, "transfer-retry-1", &main, &rent, "250").ok();
    let second = transfer(&b, USER_A, "transfer-retry-1", &main, &rent, "250").ok();
    assert_eq!(move_id(&second), move_id(&first));
    assert_eq!(b.money().available(USER_A), "750");
}

#[test]
fn rejects_a_transfer_with_insufficient_funds_and_moves_nothing() {
    let Some(b) = bank() else { return };
    let main = primary(&b, USER_A, "USDT");
    let rent = pot(&b, USER_A, "USDT", "Rent");
    b.money().fund(USER_A, None, "USDT", "100");
    let broke = transfer(&b, USER_A, "transfer-broke-1", &main, &rent, "101");
    assert_eq!(
        (broke.trpc().as_str(), broke.code().as_str()),
        ("CONFLICT", "bank.partner_insufficient_funds")
    );
    assert_eq!(b.money().available(USER_A), "100");
    assert_eq!(b.money().pot(&rent), "0");
    assert_eq!(b.money().posts(), 0);
}

#[test]
fn refuses_to_change_asset_mid_transfer() {
    let Some(b) = bank() else { return };
    let usdt = primary(&b, USER_A, "USDT");
    let eur = primary(&b, USER_A, "EUR");
    b.money().fund(USER_A, None, "USDT", "100");
    let fx = transfer(&b, USER_A, "transfer-fx-1", &usdt, &eur, "10");
    assert_eq!(fx.code(), "bank.asset_mismatch");
    assert_eq!(
        fx.message(),
        "Cannot transfer USDT into a EUR space — convert first"
    );
    assert_eq!(b.money().available(USER_A), "100");
}

#[test]
fn refuses_to_debit_a_space_the_user_has_locked_and_moves_nothing() {
    let Some(b) = bank() else { return };
    set_now(at("2026-11-02T09:00:00Z"));
    let main = primary(&b, USER_A, "USDT");
    let locked = pot(&b, USER_A, "USDT", "Locked away");
    b.money().fund(USER_A, None, "USDT", "500");
    transfer(&b, USER_A, "seed-locked-1", &main, &locked, "200").ok();
    lock_until(&b, &locked, "2026-12-02T09:00:00Z");
    let broke = transfer(&b, USER_A, "break-lock-1", &locked, &main, "50");
    assert_eq!(broke.code(), "bank.space_locked");
    assert_eq!(b.money().pot(&locked), "200");
    assert_eq!(b.money().available(USER_A), "300");
}

#[test]
fn moves_value_between_two_different_users_spaces() {
    let Some(b) = bank() else { return };
    let a = primary(&b, USER_A, "USDT");
    let bb = primary(&b, USER_B, "USDT");
    b.money().fund(USER_A, None, "USDT", "80");
    transfer(&b, USER_A, "peer-transfer-1", &a, &bb, "80").ok();
    assert_eq!(b.money().available(USER_A), "0");
    assert_eq!(b.money().available(USER_B), "80");
    assert_eq!(b.money().total("USDT"), "80");
}

#[test]
fn keeps_one_note_for_transfers_create_and_refuses_another_note_or_a_late_one_on_the_same_transfer()
{
    let Some(b) = bank() else { return };
    let from = primary(&b, USER_A, "USDT");
    let to = primary(&b, USER_B, "USDT");
    primary(&b, CARA, "USDT");
    b.money().fund(USER_A, None, "USDT", "100");
    let with_note = |id: &str, amount: &str, note: Option<&str>| {
        let note = note.map_or(String::new(), |n| format!(r#","note":"{n}""#));
        call(
            &b,
            USER_A,
            "transfers.create",
            &format!(
                r#"{{"transferId":"{id}","fromSpaceId":"{from}","toSpaceId":"{to}","amount":"{amount}"{note}}}"#
            ),
        )
    };
    let posted = with_note("create-note-0001", "10", Some("for lunch")).ok();
    let other = with_note("create-note-0001", "10", Some("a different note"));
    assert_eq!(
        (other.trpc().as_str(), other.code().as_str()),
        ("CONFLICT", "bank.transfer_message_conflict")
    );
    let bare = with_note("create-none-0001", "1", None).ok();
    let late = with_note("create-none-0001", "1", Some("too late"));
    assert_eq!(
        (late.trpc().as_str(), late.code().as_str()),
        ("CONFLICT", "bank.transfer_message_conflict")
    );
    assert_ne!(move_id(&bare), move_id(&posted));
    assert_eq!(
        b.count("SELECT count(*) FROM bank.transfer_messages WHERE note = 'for lunch'"),
        1
    );
    assert_eq!(b.money().available(USER_B), "11");
}

fn standing_order(b: &Bank, value: &str, cadence: &str, starts: &str) -> (String, String, String) {
    let main = primary(b, USER_A, "USDT");
    let rent = pot(b, USER_A, "USDT", "Rent");
    let o = order(&main, &rent, value, cadence, starts);
    let id = text(&schedule(b, USER_A, &o).ok(), "id");
    (main, rent, id)
}

#[test]
fn fires_once_even_when_the_job_runs_twice() {
    let Some(b) = bank() else { return };
    let (_, rent, id) = standing_order(&b, "100", "monthly", "2026-01-01T09:00:00Z");
    b.money().fund(USER_A, None, "USDT", "1000");
    let first = run_at(&b, "2026-01-01T10:00:00Z", 200);
    let second = run_at(&b, "2026-01-01T10:00:00Z", 200);
    assert_eq!((n(&first, "settled"), n(&second, "settled")), (1, 0));
    assert_eq!(b.money().pot(&rent), "100");
    assert_eq!(b.money().available(USER_A), "900");
    let ex = executions(&b, &id);
    assert_eq!(ex.len(), 1);
    assert_eq!(
        (n(&ex[0], "occurrence"), text(&ex[0], "status")),
        (0, "settled".to_owned())
    );
}

#[test]
fn fires_once_even_when_eight_runs_race_each_other() {
    let Some(b) = bank() else { return };
    let (_, rent, _) = standing_order(&b, "100", "monthly", "2026-01-01T09:00:00Z");
    b.money().fund(USER_A, None, "USDT", "1000");
    std::thread::scope(|s| {
        for _ in 0..8 {
            s.spawn(|| run_at(&b, "2026-01-01T10:00:00Z", 200));
        }
    });
    assert_eq!(b.money().pot(&rent), "100");
    assert_eq!(b.money().available(USER_A), "900");
}

#[test]
fn a_cancelled_standing_order_sends_nothing_more_and_cannot_be_cancelled_again() {
    let Some(b) = bank() else { return };
    let (_, rent, id) = standing_order(&b, "100", "monthly", "2026-01-01T09:00:00Z");
    b.money().fund(USER_A, None, "USDT", "1000");
    cancel(&b, USER_A, &id).ok();
    run_at(&b, "2026-01-01T10:00:00Z", 200);
    assert_eq!(b.money().pot(&rent), "0");
    assert_eq!(cancel(&b, USER_A, &id).code(), "bank.schedule_inactive");
    assert_eq!(
        cancel(&b, USER_A, &uuid()).code(),
        "bank.schedule_not_found"
    );
}

#[test]
fn one_schedule_that_throws_mid_drive_does_not_stop_every_other_standing_order_on_the_pass() {
    let Some(b) = bank() else { return };
    let main_a = primary(&b, USER_A, "USDT");
    let rent_a = pot(&b, USER_A, "USDT", "Rent A");
    let main_b = primary(&b, USER_B, "USDT");
    let rent_b = pot(&b, USER_B, "USDT", "Rent B");
    b.money().fund(USER_A, None, "USDT", "500");
    b.money().fund(USER_B, None, "USDT", "500");
    let a = text(
        &schedule(
            &b,
            USER_A,
            &order(&main_a, &rent_a, "100", "monthly", "2026-01-01T09:00:00Z"),
        )
        .ok(),
        "id",
    );
    schedule(
        &b,
        USER_B,
        &order(&main_b, &rent_b, "100", "monthly", "2026-01-01T09:00:00Z"),
    )
    .ok();
    b.money().down(USER_A, true);
    let report = run_at(&b, "2026-01-01T10:00:00Z", 200);
    let failures = arr(report.get("failures").unwrap());
    assert!(
        failures
            .iter()
            .any(|f| text(f, "scheduleId") == a && text(f, "code") == "bank.partner_unavailable"),
        "{}",
        report.compact()
    );
    assert_eq!(n(&report, "settled"), 1);
    assert_eq!(b.money().pot(&rent_b), "100");
    assert_eq!(status_of_first(&b, &a), "pending");
    assert_eq!(b.money().available(USER_A), "500");
}

#[test]
fn permanently_failing_schedules_cannot_starve_healthy_ones_under_the_batch_limit() {
    let Some(b) = bank() else { return };
    let main_a = primary(&b, USER_A, "USDT");
    let rent_a = pot(&b, USER_A, "USDT", "Poison rent");
    let main_b = primary(&b, USER_B, "USDT");
    let rent_b = pot(&b, USER_B, "USDT", "Healthy rent");
    b.money().fund(USER_A, None, "USDT", "500");
    b.money().fund(USER_B, None, "USDT", "500");
    let poison = text(
        &schedule(
            &b,
            USER_A,
            &order(&main_a, &rent_a, "100", "monthly", "2026-01-01T08:00:00Z"),
        )
        .ok(),
        "id",
    );
    let healthy = text(
        &schedule(
            &b,
            USER_B,
            &order(&main_b, &rent_b, "100", "monthly", "2026-01-01T09:00:00Z"),
        )
        .ok(),
        "id",
    );
    b.money().down(USER_A, true);
    let first = run_at(&b, "2026-01-01T10:00:00Z", 1);
    assert!(
        arr(first.get("failures").unwrap())
            .iter()
            .any(|f| text(f, "scheduleId") == poison
                && text(f, "code") == "bank.partner_unavailable")
    );
    assert_eq!(n(&first, "settled"), 0);
    let second = run_at(&b, "2026-01-01T10:00:00Z", 1);
    assert_eq!(n(&second, "settled"), 1);
    assert_eq!(b.money().pot(&rent_b), "100");
    assert_eq!(executions(&b, &healthy).len(), 1);
    assert_eq!(status_of_first(&b, &poison), "pending");
}

#[test]
fn records_a_rejection_and_moves_nothing_when_the_space_is_empty() {
    let Some(b) = bank() else { return };
    let (_, rent, id) = standing_order(&b, "100", "monthly", "2026-01-01T09:00:00Z");
    let report = run_at(&b, "2026-01-01T10:00:00Z", 200);
    assert_eq!((n(&report, "rejected"), n(&report, "settled")), (1, 0));
    assert_eq!(b.money().pot(&rent), "0");
    assert_eq!(b.money().available(USER_A), "0");
    let ex = executions(&b, &id);
    assert_eq!(
        (
            n(&ex[0], "occurrence"),
            text(&ex[0], "status"),
            text(&ex[0], "rejectionCode"),
            text(&ex[0], "partnerMoveId")
        ),
        (
            0,
            "rejected".to_owned(),
            "bank.partner_insufficient_funds".to_owned(),
            "null".to_owned()
        )
    );
}

#[test]
fn refuses_a_standing_debit_from_a_locked_space_same_gate_as_a_one_off_no_silent_drain() {
    let Some(b) = bank() else { return };
    let main = primary(&b, USER_A, "USDT");
    let locked = pot(&b, USER_A, "USDT", "Locked rent pot");
    let rent = pot(&b, USER_A, "USDT", "Rent due");
    b.money().fund(USER_A, None, "USDT", "500");
    transfer(&b, USER_A, "seed-locked-so-1", &main, &locked, "200").ok();
    lock_until(&b, &locked, "2027-01-01T00:00:00Z");
    let id = text(
        &schedule(
            &b,
            USER_A,
            &order(&locked, &rent, "50", "monthly", "2026-01-01T09:00:00Z"),
        )
        .ok(),
        "id",
    );
    let report = run_at(&b, "2026-01-01T10:00:00Z", 200);
    assert_eq!((n(&report, "rejected"), n(&report, "settled")), (1, 0));
    assert_eq!(b.money().pot(&locked), "200");
    assert_eq!(b.money().pot(&rent), "0");
    let ex = executions(&b, &id);
    assert_eq!(text(&ex[0], "rejectionCode"), "bank.space_locked");
    run_at(&b, "2026-01-15T10:00:00Z", 200);
    assert_eq!(executions(&b, &id).len(), 1);
}

#[test]
fn recovers_a_post_then_lock_crash_as_settled_never_rejected_with_money_moved() {
    let Some(b) = bank() else { return };
    let main = primary(&b, USER_A, "USDT");
    let rent = pot(&b, USER_A, "USDT", "Rent due");
    b.money().fund(USER_A, None, "USDT", "500");
    let id = text(
        &schedule(
            &b,
            USER_A,
            &order(&main, &rent, "50", "monthly", "2026-01-01T09:00:00Z"),
        )
        .ok(),
        "id",
    );
    lands_late(&b, &id, &Money::account(USER_A, Some(&rent), "USDT"), "50");
    assert_eq!(b.money().pot(&rent), "50");
    lock_until(&b, &main, "2027-01-01T00:00:00Z");
    let report = run_at(&b, "2026-01-01T10:00:00Z", 200);
    assert_eq!((n(&report, "settled"), n(&report, "rejected")), (1, 0));
    assert_eq!(b.money().pot(&rent), "50");
    assert_eq!(b.money().available(USER_A), "450");
    assert_eq!(text(&executions(&b, &id)[0], "status"), "settled");
}

#[test]
fn refuses_a_standing_credit_into_an_archived_space_and_moves_nothing() {
    let Some(b) = bank() else { return };
    let main = primary(&b, USER_A, "USDT");
    let jar = pot(&b, USER_A, "USDT", "Old jar");
    b.money().fund(USER_A, None, "USDT", "300");
    let id = text(
        &schedule(
            &b,
            USER_A,
            &order(&main, &jar, "40", "monthly", "2026-01-01T09:00:00Z"),
        )
        .ok(),
        "id",
    );
    archive(&b, USER_A, &jar);
    let report = run_at(&b, "2026-01-01T10:00:00Z", 200);
    assert_eq!((n(&report, "rejected"), n(&report, "settled")), (1, 0));
    assert_eq!(b.money().available(USER_A), "300");
    assert_eq!(
        text(&executions(&b, &id)[0], "rejectionCode"),
        "bank.space_archived"
    );
}

#[test]
fn does_not_retry_an_occurrence_that_was_rejected_a_missed_march_is_not_made_up_in_april() {
    let Some(b) = bank() else { return };
    let (_, rent, id) = standing_order(&b, "100", "monthly", "2026-01-01T00:00:00Z");
    run_at(&b, "2026-01-01T10:00:00Z", 200);
    b.money().fund(USER_A, None, "USDT", "1000");
    run_at(&b, "2026-01-15T10:00:00Z", 200);
    assert_eq!(b.money().pot(&rent), "0");
    let january = executions(&b, &id);
    assert_eq!(january.len(), 1);
    assert_eq!(
        (text(&january[0], "status"), text(&january[0], "amount")),
        ("rejected".to_owned(), "100".to_owned())
    );
    let february = run_at(&b, "2026-02-01T00:00:00Z", 200);
    assert_eq!((n(&february, "settled"), n(&february, "rejected")), (1, 0));
    assert_eq!(b.money().pot(&rent), "100");
    let ex = executions(&b, &id);
    assert_eq!(ex.len(), 2);
    assert_eq!(
        (n(&ex[1], "occurrence"), text(&ex[1], "status")),
        (1, "settled".to_owned())
    );
}

#[test]
fn fires_every_occurrence_exactly_once_across_a_catch_up_run() {
    let Some(b) = bank() else { return };
    let (_, rent, id) = standing_order(&b, "10", "daily", "2026-01-01T00:00:00Z");
    b.money().fund(USER_A, None, "USDT", "1000");
    run_at(&b, "2026-01-06T00:00:00Z", 200);
    run_at(&b, "2026-01-06T00:00:00Z", 200);
    assert_eq!(occurrences(&b, USER_A, &id), [0, 1, 2, 3, 4, 5]);
    assert_eq!(b.money().pot(&rent), "60");
}

#[test]
fn bounds_a_catch_up_pass_so_an_old_schedule_does_not_fire_a_wall_of_transfers() {
    let Some(b) = bank() else { return };
    let (_, _, id) = standing_order(&b, "1", "daily", "2026-01-01T00:00:00Z");
    b.money().fund(USER_A, None, "USDT", "1000");
    run_bounded(&b, "2026-06-01T00:00:00Z", 200.0, 3);
    assert_eq!(executions(&b, &id).len(), 3);
}

#[test]
fn re_drives_a_claim_that_was_left_pending_by_a_crashed_run_without_paying_twice() {
    let Some(b) = bank() else { return };
    let (_, rent, id) = standing_order(&b, "100", "monthly", "2026-01-01T09:00:00Z");
    b.money().fund(USER_A, None, "USDT", "1000");
    b.sql(&format!(
        "INSERT INTO bank.transfer_executions (schedule_id, occurrence, amount, status) VALUES ('{id}', 0, 100, 'pending')"
    ))
    .unwrap();
    run_at(&b, "2026-01-01T10:00:00Z", 200);
    run_at(&b, "2026-01-01T10:00:00Z", 200);
    assert_eq!(b.money().pot(&rent), "100");
    let ex = executions(&b, &id);
    assert_eq!(ex.len(), 1);
    assert_eq!(text(&ex[0], "status"), "settled");
}

#[test]
fn stops_at_the_end_of_the_schedule_window() {
    let Some(b) = bank() else { return };
    let main = primary(&b, USER_A, "USDT");
    let rent = pot(&b, USER_A, "USDT", "Rent");
    b.money().fund(USER_A, None, "USDT", "1000");
    let mut o = order(&main, &rent, "10", "daily", "2026-01-01T00:00:00Z");
    o.ends = Some("2026-01-04T00:00:00Z");
    let id = text(&schedule(&b, USER_A, &o).ok(), "id");
    run_at(&b, "2026-02-01T00:00:00Z", 200);
    assert_eq!(occurrences(&b, USER_A, &id), [0, 1, 2]);
    assert_eq!(b.status(&id), "completed");
}

#[test]
fn does_not_fire_before_the_schedule_starts() {
    let Some(b) = bank() else { return };
    let (_, _, id) = standing_order(&b, "100", "monthly", "2026-06-01T00:00:00Z");
    b.money().fund(USER_A, None, "USDT", "1000");
    let report = run_at(&b, "2026-01-01T00:00:00Z", 200);
    assert_eq!(n(&report, "schedulesConsidered"), 0);
    assert!(executions(&b, &id).is_empty());
}

#[test]
fn stops_firing_once_cancelled() {
    let Some(b) = bank() else { return };
    let (_, rent, id) = standing_order(&b, "10", "daily", "2026-01-01T00:00:00Z");
    b.money().fund(USER_A, None, "USDT", "1000");
    run_at(&b, "2026-01-01T01:00:00Z", 200);
    assert_eq!(
        cancel(&b, USER_A, &id).ok().compact(),
        r#"{"cancelled":true}"#
    );
    run_at(&b, "2026-01-10T01:00:00Z", 200);
    assert_eq!(b.money().pot(&rent), "10");
}

fn paused_after_first_firing(b: &Bank) -> (String, String) {
    let main = primary(b, USER_A, "USDT");
    let rent = pot(b, USER_A, "USDT", "Rent");
    b.money().fund(USER_A, None, "USDT", "10000");
    let id = text(
        &schedule(
            b,
            USER_A,
            &order(&main, &rent, "10", "daily", "2026-01-01T00:00:00Z"),
        )
        .ok(),
        "id",
    );
    run_at(b, "2026-01-01T01:00:00Z", 200);
    pause(b, &id);
    (rent, id)
}

fn pending(b: &Bank, id: &str, occurrence: i64) {
    b.sql(&format!(
        "INSERT INTO bank.transfer_executions (schedule_id, occurrence, amount, status) VALUES ('{id}', {occurrence}, 10, 'pending')"
    ))
    .unwrap();
}

#[test]
fn fires_nothing_at_all_while_paused_however_long_the_runner_keeps_looking() {
    let Some(b) = bank() else { return };
    let (rent, id) = paused_after_first_firing(&b);
    run_at(&b, "2026-01-10T01:00:00Z", 200);
    run_at(&b, "2026-03-01T01:00:00Z", 200);
    assert_eq!(b.money().pot(&rent), "10");
    assert_eq!(executions(&b, &id).len(), 1);
}

#[test]
fn cannot_record_a_skipped_occurrence_that_claims_value_moved() {
    let Some(b) = bank() else { return };
    let (_, id) = paused_after_first_firing(&b);
    let insert = |values: &str, columns: &str| {
        b.sql(&format!(
            "INSERT INTO bank.transfer_executions (schedule_id, occurrence, amount, status{columns}) VALUES ('{id}', {values})"
        ))
    };
    assert!(
        insert(
            "41, 10, 'skipped', 'bank.schedule_paused', 'some-ledger-tx'",
            ", rejection_code, ledger_tx_id"
        )
        .is_err()
    );
    assert!(
        insert(
            "42, 10, 'skipped', 'bank.schedule_paused', now()",
            ", rejection_code, settled_at"
        )
        .is_err()
    );
    assert!(insert("43, 10, 'skipped'", "").is_err());
    insert(
        "44, 10, 'skipped', 'bank.schedule_paused'",
        ", rejection_code",
    )
    .unwrap();
}

#[test]
fn finishes_a_claim_stranded_before_the_pause_even_if_the_order_is_never_resumed() {
    let Some(b) = bank() else { return };
    let (rent, id) = paused_after_first_firing(&b);
    pending(&b, &id, 1);
    let report = run_at(&b, "2026-06-01T00:00:00Z", 200);
    assert_eq!((n(&report, "strandedSwept"), n(&report, "settled")), (1, 1));
    assert_eq!(b.status(&id), "paused");
    let ex = executions(&b, &id);
    assert_eq!(ex.len(), 2);
    assert_eq!(text(&ex[1], "status"), "settled");
    assert_ne!(text(&ex[1], "partnerMoveId"), "null");
    assert_eq!(b.money().pot(&rent), "20");
}

#[test]
fn sweeps_idempotently_three_passes_over_one_stranded_claim_move_value_once() {
    let Some(b) = bank() else { return };
    let (rent, id) = paused_after_first_firing(&b);
    pending(&b, &id, 1);
    let first = run_at(&b, "2026-06-01T00:00:00Z", 200);
    let second = run_at(&b, "2026-06-01T00:00:00Z", 200);
    let third = run_at(&b, "2026-06-02T00:00:00Z", 200);
    assert_eq!(n(&first, "settled"), 1);
    assert_eq!((n(&second, "strandedSwept"), n(&second, "settled")), (0, 0));
    assert_eq!(n(&third, "settled"), 0);
    assert_eq!(b.money().pot(&rent), "20");
    assert_eq!(executions(&b, &id).len(), 2);
}

#[test]
fn finishes_a_claim_stranded_on_a_cancelled_order() {
    let Some(b) = bank() else { return };
    let (rent, id) = paused_after_first_firing(&b);
    pending(&b, &id, 1);
    cancel(&b, USER_A, &id).ok();
    let report = run_at(&b, "2026-06-01T00:00:00Z", 200);
    assert_eq!(n(&report, "settled"), 1);
    assert_eq!(b.money().pot(&rent), "20");
    assert_eq!(b.status(&id), "cancelled");
    assert_eq!(executions(&b, &id).len(), 2);
}

#[test]
fn does_not_consider_a_schedule_twice_when_it_is_both_due_and_stranded() {
    let Some(b) = bank() else { return };
    let main = primary(&b, USER_A, "USDT");
    let rent = pot(&b, USER_A, "USDT", "Rent");
    b.money().fund(USER_A, None, "USDT", "10000");
    let id = text(
        &schedule(
            &b,
            USER_A,
            &order(&main, &rent, "10", "daily", "2026-01-01T00:00:00Z"),
        )
        .ok(),
        "id",
    );
    pending(&b, &id, 0);
    let report = run_at(&b, "2026-01-02T00:00:00Z", 200);
    assert_eq!(n(&report, "schedulesConsidered"), 1);
    assert_eq!(n(&report, "strandedSwept"), 0);
    assert_eq!(n(&report, "settled"), 2);
    assert_eq!(b.money().pot(&rent), "20");
}

#[test]
fn can_be_given_up_on_while_paused() {
    let Some(b) = bank() else { return };
    let (rent, id) = paused_after_first_firing(&b);
    cancel(&b, USER_A, &id).ok();
    assert_eq!(b.status(&id), "cancelled");
    run_at(&b, "2026-03-01T00:00:00Z", 200);
    assert_eq!(b.money().pot(&rent), "10");
}

fn fired_standing_order(b: &Bank, user: &str) -> String {
    let main = primary(b, user, "USDT");
    let rent = pot(b, user, "USDT", "Rent");
    b.money().fund(user, None, "USDT", "1000");
    let id = text(
        &schedule(
            b,
            user,
            &order(&main, &rent, "100", "monthly", "2026-01-01T09:00:00Z"),
        )
        .ok(),
        "id",
    );
    run_at(b, "2026-01-01T10:00:00Z", 200);
    id
}

#[test]
fn refuses_user_b_and_leaves_user_as_standing_order_active() {
    let Some(b) = bank() else { return };
    let id = fired_standing_order(&b, USER_A);
    assert_eq!(cancel(&b, USER_B, &id).trpc(), "FORBIDDEN");
    assert_eq!(b.status(&id), "active");
}

#[test]
fn still_lets_the_user_who_owns_the_schedule_cancel_it() {
    let Some(b) = bank() else { return };
    let id = fired_standing_order(&b, USER_A);
    assert_eq!(
        cancel(&b, USER_A, &id).ok().compact(),
        r#"{"cancelled":true}"#
    );
    assert_eq!(b.status(&id), "cancelled");
}

#[test]
fn answers_an_archived_space_of_another_user_exactly_as_it_answers_a_uuid_that_does_not_exist() {
    let Some(b) = bank() else { return };
    let mine = primary(&b, USER_B, "USDT");
    b.money().fund(USER_B, None, "USDT", "10");
    let theirs = pot(&b, USER_A, "USDT", "Holiday fund");
    archive(&b, USER_A, &theirs);
    let not_yours = transfer(
        &b,
        USER_B,
        "probe-0001",
        &mine,
        &theirs,
        "0.000000000000000001",
    );
    let absent = transfer(
        &b,
        USER_B,
        "probe-0002",
        &mine,
        "5f2b7c1e-0000-4000-8000-000000000000",
        "0.000000000000000001",
    );
    assert_eq!(not_yours.wire_shape(), absent.wire_shape());
    assert_eq!(not_yours.trpc(), "NOT_FOUND");
    assert_eq!(not_yours.message(), "No such space");
    assert!(!not_yours.1.compact().contains(&theirs));
}

#[test]
fn answers_a_foreign_asset_space_of_another_user_the_same_way_the_asset_does_not_leak_either() {
    let Some(b) = bank() else { return };
    let mine = primary(&b, USER_B, "USDT");
    b.money().fund(USER_B, None, "USDT", "10");
    let theirs = pot(&b, USER_A, "EUR", "Holiday fund");
    let not_yours = transfer(&b, USER_B, "probe-0003", &mine, &theirs, "1");
    let absent = transfer(
        &b,
        USER_B,
        "probe-0004",
        &mine,
        "5f2b7c1e-0000-4000-8000-000000000001",
        "1",
    );
    assert_eq!(not_yours.wire_shape(), absent.wire_shape());
    assert!(!not_yours.message().contains("EUR"));
    assert!(!not_yours.message().contains("Holiday fund"));
}

#[test]
fn still_gives_the_owner_the_full_actionable_message_including_the_name() {
    let Some(b) = bank() else { return };
    let main = primary(&b, USER_A, "USDT");
    b.money().fund(USER_A, None, "USDT", "100");
    let mine = pot(&b, USER_A, "USDT", "Holiday fund");
    archive(&b, USER_A, &mine);
    let err = transfer(&b, USER_A, "owner-0001", &main, &mine, "1");
    assert_eq!(err.message(), "Space \"Holiday fund\" is archived");
    assert_eq!(err.trpc(), "CONFLICT");
    let eur = pot(&b, USER_A, "EUR", "Trip");
    let mismatch = transfer(&b, USER_A, "owner-0002", &main, &eur, "1");
    assert_eq!(
        mismatch.message(),
        "Cannot transfer USDT into a EUR space — convert first"
    );
}

#[test]
fn still_lets_a_transfer_to_another_user_succeed_this_is_product_not_a_leak() {
    let Some(b) = bank() else { return };
    let mine = primary(&b, USER_B, "USDT");
    let theirs = primary(&b, USER_A, "USDT");
    b.money().fund(USER_B, None, "USDT", "80");
    let sent = transfer(&b, USER_B, "peer-0001", &mine, &theirs, "80").ok();
    assert_eq!(text(&sent, "amount"), "80");
    assert_eq!(b.money().available(USER_A), "80");
    assert_eq!(b.money().available(USER_B), "0");
}

#[test]
fn reports_the_callers_own_empty_balance_honestly_even_paying_a_stranger() {
    let Some(b) = bank() else { return };
    let mine = primary(&b, USER_B, "USDT");
    let theirs = primary(&b, USER_A, "USDT");
    b.money().fund(USER_B, None, "USDT", "1");
    let err = transfer(&b, USER_B, "broke-0001", &mine, &theirs, "500");
    assert_eq!(
        (err.trpc().as_str(), err.code().as_str()),
        ("CONFLICT", "bank.partner_insufficient_funds")
    );
    assert_eq!(b.money().available(USER_B), "1");
}

#[test]
fn closes_the_same_oracle_on_the_standing_order_surface() {
    let Some(b) = bank() else { return };
    let mine = primary(&b, USER_B, "USDT");
    let theirs = pot(&b, USER_A, "EUR", "Holiday fund");
    let not_yours = schedule(
        &b,
        USER_B,
        &order(&mine, &theirs, "10", "monthly", "2026-01-01T09:00:00Z"),
    );
    let absent = schedule(
        &b,
        USER_B,
        &order(
            &mine,
            "5f2b7c1e-0000-4000-8000-000000000003",
            "10",
            "monthly",
            "2026-01-01T09:00:00Z",
        ),
    );
    assert_eq!(not_yours.wire_shape(), absent.wire_shape());
    assert_eq!(not_yours.trpc(), "NOT_FOUND");
    assert_eq!(
        b.count(&format!(
            "SELECT count(*) FROM bank.scheduled_transfers WHERE from_space_id = '{mine}'"
        )),
        0
    );
}

const NOW: &str = "2026-11-02T09:00:00.000Z";
const TOMORROW: &str = "2026-11-03T09:00:00.000Z";

fn tomorrow_plus(ms: i64) -> String {
    Instant(at(TOMORROW) + ms).iso()
}

#[test]
fn posts_nothing_today_posts_once_on_its_date_ends_and_a_second_pass_posts_nothing() {
    let Some(b) = bank() else { return };
    set_now(at(NOW));
    let main = primary(&b, USER_A, "USDT");
    let rent = pot(&b, USER_A, "USDT", "Rent");
    b.money().fund(USER_A, None, "USDT", "100");
    let id = text(
        &schedule(&b, USER_A, &order(&main, &rent, "25", "once", TOMORROW)).ok(),
        "id",
    );
    let row = listed(&b, USER_A, &id);
    assert_eq!(
        (
            text(&row, "cadence"),
            text(&row, "status"),
            text(&row, "nextRunAt"),
            n(&row, "revision")
        ),
        (
            "once".to_owned(),
            "active".to_owned(),
            TOMORROW.to_owned(),
            1
        )
    );
    assert_eq!(n(&run_at(&b, NOW, 10), "settled"), 0);
    assert_eq!(b.money().pot(&rent), "0");
    assert_eq!(n(&run_at(&b, &tomorrow_plus(60_000), 10), "settled"), 1);
    assert_eq!(b.money().pot(&rent), "25");
    assert_eq!(b.money().available(USER_A), "75");
    assert_eq!(b.status(&id), "completed");
    let posts = b.money().posts();
    let later = run_at(&b, &tomorrow_plus(40 * DAY), 10);
    assert_eq!(
        (n(&later, "settled"), n(&later, "schedulesConsidered")),
        (0, 0)
    );
    assert_eq!(b.money().posts(), posts);
    let ex = executions(&b, &id);
    assert_eq!(ex.len(), 1);
    assert_eq!(
        (
            n(&ex[0], "occurrence"),
            text(&ex[0], "amount"),
            text(&ex[0], "status"),
            text(&ex[0], "rejectionCode")
        ),
        (0, "25".to_owned(), "settled".to_owned(), "null".to_owned())
    );
}

#[test]
fn has_a_date_and_no_end_date_an_end_is_refused_by_the_service_and_by_the_table() {
    let Some(b) = bank() else { return };
    let main = primary(&b, USER_A, "USDT");
    let rent = pot(&b, USER_A, "USDT", "Rent");
    let ends = tomorrow_plus(DAY);
    let mut o = order(&main, &rent, "5", "once", TOMORROW);
    o.ends = Some(&ends);
    assert_eq!(schedule(&b, USER_A, &o).code(), "bank.validation_failed");
    let refused = b.sql(&format!(
        "INSERT INTO bank.scheduled_transfers (id, user_id, asset_id, from_space_id, to_space_id, amount, cadence, starts_at, ends_at, next_run_at) \
         VALUES ('{}', '{USER_A}', 'USDT', '{main}', '{rent}', 5, 'once', '{TOMORROW}', '{ends}', '{TOMORROW}')",
        uuid()
    ));
    assert_eq!(
        refused,
        Err("scheduled_transfers_once_no_end_ck".to_owned())
    );
}

#[test]
fn is_recorded_as_failed_with_insufficient_funds_posts_nothing_is_not_made_up_and_the_next_run_happens()
 {
    let Some(b) = bank() else { return };
    set_now(at(NOW));
    let main = primary(&b, USER_A, "USDT");
    let rent = pot(&b, USER_A, "USDT", "Rent");
    b.money().fund(USER_A, None, "USDT", "4");
    let id = text(
        &schedule(&b, USER_A, &order(&main, &rent, "10", "weekly", TOMORROW)).ok(),
        "id",
    );
    let posts = b.money().posts();
    let first = run_at(&b, &tomorrow_plus(60_000), 10);
    assert_eq!((n(&first, "rejected"), n(&first, "settled")), (1, 0));
    assert_eq!(b.money().posts(), posts);
    assert_eq!(b.money().available(USER_A), "4");
    b.money().fund(USER_A, None, "USDT", "20");
    assert_eq!(
        n(&run_at(&b, &tomorrow_plus(7 * DAY + 60_000), 10), "settled"),
        1
    );
    assert_eq!(b.money().pot(&rent), "10");
    let ex = executions(&b, &id);
    assert_eq!(ex.len(), 2);
    assert_eq!(
        (
            text(&ex[0], "status"),
            text(&ex[0], "partnerMoveId"),
            text(&ex[0], "rejectionCode")
        ),
        (
            "rejected".to_owned(),
            "null".to_owned(),
            "bank.partner_insufficient_funds".to_owned()
        )
    );
    assert_eq!(
        (n(&ex[1], "occurrence"), text(&ex[1], "status")),
        (1, "settled".to_owned())
    );
}

#[test]
fn http_without_schedule_id_is_400() {
    let Some(b) = bank() else { return };
    let main = primary(&b, USER_A, "USDT");
    let rent = pot(&b, USER_A, "USDT", "Rent");
    let res = call(
        &b,
        USER_A,
        "transfers.schedule",
        &format!(
            r#"{{"fromSpaceId":"{main}","toSpaceId":"{rent}","amount":"100","cadence":"monthly","startsAt":"2026-01-01T09:00:00.000Z"}}"#
        ),
    );
    assert_eq!(res.0, 400);
    assert_eq!(b.count("SELECT count(*) FROM bank.scheduled_transfers"), 0);
}

#[test]
fn two_schedule_calls_with_the_same_schedule_id_one_row() {
    let Some(b) = bank() else { return };
    let main = primary(&b, USER_A, "USDT");
    let rent = pot(&b, USER_A, "USDT", "Rent");
    let o = order(&main, &rent, "100", "monthly", "2026-01-01T09:00:00.000Z");
    let first = schedule(&b, USER_A, &o).ok();
    let retry = schedule(&b, USER_A, &o).ok();
    assert_eq!(text(&first, "id"), o.id);
    assert_eq!(text(&retry, "id"), o.id);
    assert_eq!(b.count("SELECT count(*) FROM bank.scheduled_transfers"), 1);
}

#[test]
fn same_schedule_id_with_different_amount_refuses_bank_schedule_conflict() {
    let Some(b) = bank() else { return };
    let main = primary(&b, USER_A, "USDT");
    let rent = pot(&b, USER_A, "USDT", "Rent");
    let o = order(&main, &rent, "100", "monthly", "2026-01-01T09:00:00.000Z");
    schedule(&b, USER_A, &o).ok();
    let more = Order {
        amount: "200",
        id: o.id.clone(),
        ..order(&main, &rent, "200", "monthly", "2026-01-01T09:00:00.000Z")
    };
    assert_eq!(schedule(&b, USER_A, &more).code(), "bank.schedule_conflict");
}

#[test]
fn same_schedule_id_with_the_same_window_returns_the_stored_schedule_and_posts_nothing() {
    let Some(b) = bank() else { return };
    let main = primary(&b, USER_A, "USDT");
    let rent = pot(&b, USER_A, "USDT", "Rent");
    b.money().fund(USER_A, None, "USDT", "50");
    let mut o = order(&main, &rent, "10", "monthly", "2026-01-01T09:00:00.000Z");
    o.ends = Some("2026-06-01T09:00:00.000Z");
    let first = schedule(&b, USER_A, &o).ok();
    let posts = b.money().posts();
    let mut again = Order {
        id: o.id.clone(),
        ..order(&main, &rent, "10", "monthly", "2026-01-01T09:00:00Z")
    };
    again.ends = Some("2026-06-01T09:00:00Z");
    let retry = schedule(&b, USER_A, &again).ok();
    assert_eq!(text(&retry, "id"), text(&first, "id"));
    let row = listed(&b, USER_A, &o.id);
    assert_eq!(
        (text(&row, "startsAt"), text(&row, "endsAt")),
        (
            "2026-01-01T09:00:00.000Z".to_owned(),
            "2026-06-01T09:00:00.000Z".to_owned()
        )
    );
    assert_eq!(b.money().posts(), posts);
    assert_eq!(b.money().available(USER_A), "50");
    assert_eq!(b.count("SELECT count(*) FROM bank.scheduled_transfers"), 1);
    assert_eq!(b.count("SELECT count(*) FROM bank.transfer_executions"), 0);
}

#[test]
fn refuses_a_same_id_retry_that_changes_starts_at_and_keeps_the_stored_window_firing() {
    let Some(b) = bank() else { return };
    let main = primary(&b, USER_A, "USDT");
    let rent = pot(&b, USER_A, "USDT", "Rent");
    let o = order(&main, &rent, "10", "daily", "2026-01-01T00:00:00.000Z");
    schedule(&b, USER_A, &o).ok();
    b.money().fund(USER_A, None, "USDT", "100");
    let moved = Order {
        id: o.id.clone(),
        ..order(&main, &rent, "10", "daily", "2026-02-01T00:00:00.000Z")
    };
    assert_eq!(
        schedule(&b, USER_A, &moved).code(),
        "bank.schedule_conflict"
    );
    assert_eq!(b.money().posts(), 0);
    let row = listed(&b, USER_A, &o.id);
    assert_eq!(
        (text(&row, "startsAt"), text(&row, "endsAt")),
        ("2026-01-01T00:00:00.000Z".to_owned(), "null".to_owned())
    );
    assert_eq!(
        n(&run_at(&b, "2026-01-01T10:00:00.000Z", 200), "settled"),
        1
    );
    assert_eq!(b.money().pot(&rent), "10");
    assert_eq!(b.money().available(USER_A), "90");
}

#[test]
fn refuses_a_same_id_retry_that_changes_ends_at_and_keeps_firing_past_that_end() {
    let Some(b) = bank() else { return };
    let main = primary(&b, USER_A, "USDT");
    let rent = pot(&b, USER_A, "USDT", "Rent");
    let o = order(&main, &rent, "10", "daily", "2026-01-01T00:00:00.000Z");
    schedule(&b, USER_A, &o).ok();
    b.money().fund(USER_A, None, "USDT", "100");
    let mut ended = Order {
        id: o.id.clone(),
        ..order(&main, &rent, "10", "daily", "2026-01-01T00:00:00.000Z")
    };
    ended.ends = Some("2026-01-02T00:00:00.000Z");
    assert_eq!(
        schedule(&b, USER_A, &ended).code(),
        "bank.schedule_conflict"
    );
    run_at(&b, "2026-01-03T10:00:00.000Z", 200);
    assert_eq!(occurrences(&b, USER_A, &o.id), [0, 1, 2]);
    assert_eq!(b.money().pot(&rent), "30");
}

#[test]
fn two_caller_schedule_ids_still_create_two_rows() {
    let Some(b) = bank() else { return };
    let main = primary(&b, USER_A, "USDT");
    let rent = pot(&b, USER_A, "USDT", "Rent");
    let one = order(&main, &rent, "10", "monthly", "2026-01-01T09:00:00.000Z");
    let two = order(&main, &rent, "10", "monthly", "2026-01-01T09:00:00.000Z");
    assert_ne!(
        text(&schedule(&b, USER_A, &one).ok(), "id"),
        text(&schedule(&b, USER_A, &two).ok(), "id")
    );
    assert_eq!(b.count("SELECT count(*) FROM bank.scheduled_transfers"), 2);
}

fn seed_schedule(b: &Bank) -> String {
    let mut c = b.db.client();
    let spaces = c
        .query(
            "INSERT INTO bank.spaces (user_id, asset_id, kind, name) VALUES ($1, 'USDT', 'named', $2), ($1, 'USDT', 'named', $3) RETURNING id::text",
            &[&USER_A, &format!("From {}", uuid()), &format!("To {}", uuid())],
        )
        .unwrap();
    let (from, to): (String, String) = (spaces[0].get(0), spaces[1].get(0));
    c.query_one(
        "INSERT INTO bank.scheduled_transfers (user_id, asset_id, from_space_id, to_space_id, amount, cadence, starts_at, next_run_at) \
         VALUES ($1, 'USDT', $2::text::uuid, $3::text::uuid, '1'::numeric, 'monthly', now(), now()) RETURNING id::text",
        &[&USER_A, &from, &to],
    )
    .unwrap()
    .get(0)
}

const OMITTED_LEDGER_TX: &str = "transfer_executions_rejected_omits_ledger_tx_ck";
const REJECTED_HAS_CODE: &str = "transfer_executions_rejected_has_code_ck";
const SETTLED_HAS_TX: &str = "transfer_executions_settled_has_tx_ck";

fn firing(b: &Bank, id: &str, occurrence: i64, columns: &str, values: &str) -> Result<u64, String> {
    b.sql(&format!(
        "INSERT INTO bank.transfer_executions (schedule_id, occurrence, amount, status{columns}) \
         SELECT id, {occurrence}, amount, {values} FROM bank.scheduled_transfers WHERE id = '{id}'"
    ))
}

#[test]
fn refuses_a_rejected_firing_that_points_at_a_ledger_posting() {
    let Some(b) = bank() else { return };
    let id = seed_schedule(&b);
    assert_eq!(
        firing(
            &b,
            &id,
            0,
            ", rejection_code, ledger_tx_id",
            "'rejected', 'ledger.insufficient_funds', id::text"
        ),
        Err(OMITTED_LEDGER_TX.to_owned())
    );
}

#[test]
fn stores_a_rejected_firing_that_has_a_code_and_a_null_ledger_tx() {
    let Some(b) = bank() else { return };
    let id = seed_schedule(&b);
    assert_eq!(
        firing(
            &b,
            &id,
            0,
            ", rejection_code",
            "'rejected', 'ledger.insufficient_funds'"
        ),
        Ok(1)
    );
    assert_eq!(
        b.count(&format!(
            "SELECT count(*) FROM bank.transfer_executions WHERE schedule_id = '{id}' AND ledger_tx_id IS NULL AND amount = '1'::numeric"
        )),
        1
    );
}

#[test]
fn still_refuses_a_rejected_firing_with_no_rejection_code() {
    let Some(b) = bank() else { return };
    let id = seed_schedule(&b);
    assert_eq!(
        firing(&b, &id, 0, "", "'rejected'"),
        Err(REJECTED_HAS_CODE.to_owned())
    );
}

#[test]
fn still_refuses_a_settled_firing_with_no_ledger_id() {
    let Some(b) = bank() else { return };
    let id = seed_schedule(&b);
    assert_eq!(
        firing(&b, &id, 0, ", settled_at", "'settled', now()"),
        Err(SETTLED_HAS_TX.to_owned())
    );
}

#[test]
fn still_refuses_a_settled_firing_with_a_ledger_id_and_no_settled_at() {
    let Some(b) = bank() else { return };
    let id = seed_schedule(&b);
    assert_eq!(
        firing(&b, &id, 0, ", ledger_tx_id", "'settled', id::text"),
        Err(SETTLED_HAS_TX.to_owned())
    );
}

#[test]
fn stores_a_settled_firing_that_has_a_ledger_id_and_settled_at() {
    let Some(b) = bank() else { return };
    let id = seed_schedule(&b);
    assert_eq!(
        firing(
            &b,
            &id,
            0,
            ", ledger_tx_id, settled_at",
            "'settled', id::text, now()"
        ),
        Ok(1)
    );
}

fn job(door: &BankDoor, signed_as: Option<&str>) -> (u16, String) {
    let headers = signed_as.map_or_else(Vec::new, |s| signed(s, ""));
    let res = door.handle_from(
        &Request {
            method: "POST",
            url: "/internal/jobs/run-due-transfers",
            headers: &headers,
            body: "",
        },
        "req-transfers-job",
        "127.0.0.1",
    );
    (res.status, res.body)
}

#[test]
fn the_job_door_refuses_unsigned_then_a_switched_off_flag_then_runs_the_owners_batch() {
    let Some(b) = bank() else { return };
    let (_, rent, _) = standing_order(&b, "10", "monthly", "2026-01-01T09:00:00Z");
    b.money().fund(USER_A, None, "USDT", "100");
    set_now(at("2026-01-01T10:00:00Z"));
    let off = b.reopened(Owner {
        scheduled: false,
        ..Owner::default()
    });
    assert_eq!(
        job(&off, None),
        (
            401,
            r#"{"error":"service credentials required","code":"bank.unauthenticated"}"#.to_owned()
        )
    );
    assert_eq!(
        job(&off, Some("svc-bank")),
        (
            503,
            r#"{"error":"scheduled transfers are disabled","code":"bank.transfers_disabled"}"#
                .to_owned()
        )
    );
    let unset = b.reopened(Owner {
        batch: None,
        ..Owner::default()
    });
    let (status, body) = job(&unset, Some("svc-bank"));
    assert_eq!(status, 400);
    assert!(body.contains("bank.transfer_due_limit_unset"), "{body}");
    assert_eq!(b.money().posts(), 0);
    assert_eq!(
        job(&b.door, Some("svc-bank")),
        (
            200,
            r#"{"schedulesConsidered":1,"settled":1,"rejected":0,"alreadyFired":0,"strandedSwept":0,"failures":[]}"#
                .to_owned()
        )
    );
    assert_eq!(b.money().pot(&rent), "10");
}

#[test]
fn with_no_partner_bank_an_occurrence_is_rejected_and_never_retried() {
    let Some(b) = bank() else { return };
    let (_, rent, id) = standing_order(&b, "100", "monthly", "2026-01-01T09:00:00Z");
    b.money().fund(USER_A, None, "USDT", "500");
    let posts = b.money().posts();
    let nobody = partner_wiring(&[]);
    let report = run_with(&b, &nobody, "2026-01-01T10:00:00Z", 200.0, 12);
    assert_eq!((report.rejected, report.settled), (1, 0));
    assert_eq!(b.money().posts(), posts);
    assert_eq!(b.money().pot(&rent), "0");
    assert_eq!(b.money().available(USER_A), "500");
    let ex = executions(&b, &id);
    assert_eq!(
        (text(&ex[0], "status"), text(&ex[0], "rejectionCode")),
        ("rejected".to_owned(), "bank.no_partner_bank".to_owned())
    );
    let again = run_bounded(&b, "2026-01-01T11:00:00Z", 200.0, 12);
    assert_eq!((again.rejected, again.settled), (0, 0));
    assert_eq!(b.money().posts(), posts);
}

fn publish_terms(b: &Bank, per_transfer: &str, daily: &str) {
    b.sql(&format!(
        "INSERT INTO bank.personal_transfer_terms (asset_id, per_transfer_limit, daily_limit, fee) \
         VALUES ('USDT', {per_transfer}, {daily}, 0)"
    ))
    .unwrap();
}

fn to_user(b: &Bank, user: &str, id: &str, from: &str, to: &str, amount: &str) -> Answer {
    call(
        b,
        user,
        "transfers.toUser",
        &format!(
            r#"{{"transferId":"{id}","fromSpaceId":"{from}","toUserId":"{to}","amount":"{amount}"}}"#
        ),
    )
}

fn schedule_to_user(b: &Bank, from: &str, to_user: &str, amount: &str) -> String {
    let id = uuid();
    let to = primary(b, to_user, "USDT");
    b.sql(&format!(
        "INSERT INTO bank.scheduled_transfers \
         (id, user_id, asset_id, from_space_id, to_space_id, amount, cadence, starts_at, next_run_at) \
         VALUES ('{id}', '{USER_A}', 'USDT', '{from}', '{to}', {amount}, 'daily', \
         '2026-01-01T09:00:00Z', '2026-01-01T09:00:00Z')"
    ))
    .unwrap();
    id
}

#[test]
fn a_standing_order_to_another_person_above_the_per_transfer_limit_is_rejected_and_moves_nothing() {
    let Some(b) = bank() else { return };
    publish_terms(&b, "10", "10");
    let a = primary(&b, USER_A, "USDT");
    primary(&b, USER_B, "USDT");
    b.money().fund(USER_A, None, "USDT", "1000");
    set_now(at("2026-01-01T08:00:00Z"));
    let direct = to_user(&b, USER_A, &uuid(), &a, USER_B, "500");
    assert_eq!(direct.code(), "bank.personal_transfer_limit_exceeded");
    let id = schedule_to_user(&b, &a, USER_B, "500");
    run_at(&b, "2026-01-01T10:00:00Z", 200);
    assert_eq!(b.money().available(USER_B), "0");
    assert_eq!(b.money().available(USER_A), "1000");
    let ex = executions(&b, &id);
    assert_eq!(ex.len(), 1);
    assert_eq!(text(&ex[0], "status"), "rejected");
    run_at(&b, "2026-01-01T10:00:00Z", 200);
    assert_eq!(executions(&b, &id).len(), 1);
    assert_eq!(b.money().available(USER_B), "0");
}

#[test]
fn standing_order_runs_to_another_person_count_toward_the_daily_limit() {
    let Some(b) = bank() else { return };
    publish_terms(&b, "10", "10");
    let a = primary(&b, USER_A, "USDT");
    primary(&b, USER_B, "USDT");
    b.money().fund(USER_A, None, "USDT", "1000");
    schedule_to_user(&b, &a, USER_B, "6");
    run_at(&b, "2026-01-01T10:00:00Z", 200);
    assert_eq!(b.money().available(USER_B), "6");
    set_now(at("2026-01-01T11:00:00Z"));
    let direct = to_user(&b, USER_A, &uuid(), &a, USER_B, "6");
    assert_eq!(direct.code(), "bank.personal_transfer_daily_limit_exceeded");
    assert_eq!(b.money().available(USER_B), "6");
    let (_, rent, _) = standing_order(&b, "100", "daily", "2026-01-01T09:00:00Z");
    run_at(&b, "2026-01-01T12:00:00Z", 200);
    assert_eq!(b.money().pot(&rent), "100");
}

struct InactiveTransfer;

impl svc_bank::kyc_gates::KycGates for InactiveTransfer {
    fn read(
        &self,
        _user_id: &str,
    ) -> Result<svc_bank::kyc_gates::KycGatesState, svc_bank::errors::Refusal> {
        let mut caps = BTreeMap::new();
        for c in svc_bank::kyc_gates::CAPABILITIES {
            caps.insert(
                c.to_owned(),
                svc_bank::kyc_gates::KycCapabilityState::Active,
            );
        }
        caps.insert(
            "transfer_crypto".to_owned(),
            svc_bank::kyc_gates::KycCapabilityState::Inactive,
        );
        Ok(svc_bank::kyc_gates::KycGatesState {
            mapped: true,
            capabilities: caps,
        })
    }
}

#[test]
fn a_standing_order_to_another_person_stops_paying_once_compliance_switches_the_sender_off() {
    let Some(b) = bank() else { return };
    publish_terms(&b, "1000", "10000");
    let a = primary(&b, USER_A, "USDT");
    primary(&b, USER_B, "USDT");
    b.money().fund(USER_A, None, "USDT", "100");
    set_now(at("2026-01-01T08:00:00Z"));
    let id = schedule_to_user(&b, &a, USER_B, "25");
    let partner = b.door.partner();
    let mut w = transfers_wiring(&b.identity, &b.owner);
    w.kyc_gates = Some(Box::new(InactiveTransfer));
    let store = b.store();
    let custody = partner.custody(&store);
    let d = transfers::Deps {
        store: &store,
        ledger: &EmptyLedger,
        custody: &custody,
        partner,
        w: &w,
        now: Instant(at("2026-01-01T10:00:00Z")),
    };
    let refused = transfers::personal::send(
        &d,
        &transfers::personal::SendInput {
            actor_user_id: USER_A,
            transfer_id: "standing-order-gate-direct-1",
            from_space_id: &a,
            to_user_id: USER_B,
            amount: amt("25"),
            note: None,
            reference: None,
            request_id: None,
        },
    );
    assert!(refused.is_err(), "the gate refuses the one-off send");
    schedules::run_due(&d, Some(200.0), 10).unwrap();
    assert_eq!(b.money().available(USER_B), "0");
    assert_eq!(b.money().available(USER_A), "100");
    let ex = executions(&b, &id);
    assert_eq!(text(&ex[0], "status"), "rejected");
}

#[test]
fn a_standing_order_to_another_person_pays_nothing_while_its_sender_is_frozen() {
    let Some(b) = bank() else { return };
    publish_terms(&b, "1000", "10000");
    let a = primary(&b, USER_A, "USDT");
    primary(&b, USER_B, "USDT");
    b.money().fund(USER_A, None, "USDT", "100");
    set_now(at("2026-01-01T08:00:00Z"));
    let id = schedule_to_user(&b, &a, USER_B, "25");
    b.identity.0.set_status(USER_A, RecipientStatus::Frozen);
    run_at(&b, "2026-01-01T10:00:00Z", 200);
    let ex = executions(&b, &id);
    assert_eq!(
        (text(&ex[0], "status"), text(&ex[0], "rejectionCode")),
        ("rejected".to_owned(), "bank.sender_cannot_send".to_owned())
    );
    assert_eq!(b.money().available(USER_A), "100");
    assert_eq!(b.money().available(USER_B), "0");
    assert_eq!(b.money().posts(), 0);
}

#[test]
fn a_standing_order_to_another_person_above_the_senders_extra_checks_allowance_is_rejected_as_a_one_off_send_is()
 {
    let Some(b) = bank() else { return };
    publish_terms(&b, "1000", "10000");
    let a = primary(&b, USER_A, "USDT");
    primary(&b, USER_B, "USDT");
    b.money().fund(USER_A, None, "USDT", "100");
    set_now(at("2026-01-01T08:00:00Z"));
    b.identity.0.extras.lock().unwrap().insert(
        USER_A.to_owned(),
        Extras {
            controls: vec!["TEST-control".to_owned()],
            allowance: Some(("5".to_owned(), "USDT".to_owned())),
        },
    );
    let direct = to_user(&b, USER_A, &uuid(), &a, USER_B, "25");
    assert_eq!(direct.code(), "bank.extra_controls_pending");
    let id = schedule_to_user(&b, &a, USER_B, "25");
    run_at(&b, "2026-01-01T10:00:00Z", 200);
    assert_eq!(b.money().available(USER_B), "0");
    assert_eq!(b.money().available(USER_A), "100");
    let ex = executions(&b, &id);
    assert_eq!(ex.len(), 1);
    assert_eq!(text(&ex[0], "status"), "rejected");
    schedule_to_user(&b, &a, USER_B, "5");
    run_at(&b, "2026-01-01T10:00:00Z", 200);
    assert_eq!(b.money().available(USER_B), "5");
}

/// The partner makes the move after all; nobody told us.
fn lands_late(b: &Bank, id: &str, to: &svc_bank::partner::AccountRef, amount: &str) {
    b.money()
        .0
        .lock()
        .book
        .transfer(
            &format!("bank.transfer.sched:{id}:0"),
            &Money::account(USER_A, None, "USDT"),
            to,
            amt(amount),
            clock(),
        )
        .unwrap();
}

fn status_of_first(b: &Bank, id: &str) -> String {
    let ex = executions(b, id);
    assert_eq!(ex.len(), 1);
    text(&ex[0], "status")
}

#[test]
fn a_run_whose_post_landed_but_whose_answer_was_lost_still_counts_toward_the_daily_limit_and_settles_once()
 {
    let Some(b) = bank() else { return };
    publish_terms(&b, "10", "10");
    let a = primary(&b, USER_A, "USDT");
    primary(&b, USER_B, "USDT");
    b.money().fund(USER_A, None, "USDT", "1000");
    let id = schedule_to_user(&b, &a, USER_B, "6");
    b.money().lose_next_reply(USER_A);
    run_at(&b, "2026-01-01T10:00:00Z", 200);
    b.money().down(USER_A, false);
    assert_eq!(b.money().available(USER_B), "6");
    set_now(at("2026-01-01T11:00:00Z"));
    let direct = to_user(&b, USER_A, &uuid(), &a, USER_B, "6");
    assert_eq!(direct.code(), "bank.personal_transfer_daily_limit_exceeded");
    assert_eq!(b.money().available(USER_B), "6");
    run_at(&b, "2026-01-01T12:00:00Z", 200);
    assert_eq!(status_of_first(&b, &id), "settled");
    assert_eq!(b.money().available(USER_B), "6");
    assert_eq!(b.money().available(USER_A), "994");
}

#[test]
fn a_refused_run_whose_earlier_post_may_still_land_stays_pending_until_its_key_decides_it() {
    let Some(b) = bank() else { return };
    publish_terms(&b, "10", "10");
    let a = primary(&b, USER_A, "USDT");
    primary(&b, USER_B, "USDT");
    b.money().fund(USER_A, None, "USDT", "1000");
    let id = schedule_to_user(&b, &a, USER_B, "6");
    b.money().down(USER_A, true);
    run_at(&b, "2026-01-01T10:00:00Z", 200);
    b.money().down(USER_A, false);
    assert_eq!(status_of_first(&b, &id), "pending");
    b.sql("UPDATE bank.personal_transfer_terms SET per_transfer_limit = 1")
        .unwrap();
    run_at(&b, "2026-01-01T10:05:00Z", 200);
    assert_eq!(status_of_first(&b, &id), "pending");
    lands_late(&b, &id, &Money::account(USER_B, None, "USDT"), "6");
    run_at(&b, "2026-01-01T10:10:00Z", 200);
    assert_eq!(status_of_first(&b, &id), "settled");
    assert_eq!(b.money().available(USER_B), "6");
}

#[test]
fn a_refused_run_past_the_in_flight_bound_with_nothing_under_its_key_is_rejected_and_releases_its_reservation()
 {
    let Some(b) = bank() else { return };
    publish_terms(&b, "10", "10");
    let a = primary(&b, USER_A, "USDT");
    primary(&b, USER_B, "USDT");
    b.money().fund(USER_A, None, "USDT", "1000");
    let id = schedule_to_user(&b, &a, USER_B, "6");
    b.money().down(USER_A, true);
    run_at(&b, "2026-01-01T10:00:00Z", 200);
    b.money().down(USER_A, false);
    b.sql("UPDATE bank.personal_transfer_terms SET per_transfer_limit = 1")
        .unwrap();
    b.sql(
        "UPDATE bank.transfer_executions SET post_attempted_at = post_attempted_at - interval '8 minutes'",
    )
    .unwrap();
    run_at(&b, "2026-01-01T10:10:00Z", 200);
    assert_eq!(status_of_first(&b, &id), "rejected");
    assert_eq!(b.money().available(USER_B), "0");
    b.sql("UPDATE bank.personal_transfer_terms SET per_transfer_limit = 10")
        .unwrap();
    set_now(at("2026-01-01T11:00:00Z"));
    to_user(&b, USER_A, &uuid(), &a, USER_B, "10").ok();
    assert_eq!(b.money().available(USER_B), "10");
}

#[test]
fn a_claim_already_attempted_waits_out_the_bound_after_a_refusal() {
    let Some(b) = bank() else { return };
    publish_terms(&b, "1", "10");
    let a = primary(&b, USER_A, "USDT");
    primary(&b, USER_B, "USDT");
    b.money().fund(USER_A, None, "USDT", "1000");
    let id = schedule_to_user(&b, &a, USER_B, "6");
    let mut c = b.db.client();
    c.batch_execute(&format!(
        "INSERT INTO bank.transfer_executions (schedule_id, occurrence, amount, status, post_attempted_at) VALUES ('{id}', 0, 6, 'pending', now())"
    ))
    .unwrap();
    drop(c);
    run_at(&b, "2026-01-01T10:00:00Z", 200);
    assert_eq!(status_of_first(&b, &id), "pending");
}
