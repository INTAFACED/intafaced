#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    clippy::too_many_arguments,
    reason = "a test: a failure is the point"
)]

use crate::support;
use std::cell::Cell;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use k256::ecdsa::SigningKey;
use service_kit::approvals::{
    ConsumeError, ConsumeInput, Consumed, Facts, PrincipalBinding, random_uuid,
};
use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::money::Amount;
use service_kit::s2s::{self};
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use service_kit::time::Instant;
use sha2::Digest;
use sha3::Keccak256;
use svc_bank::door::{self, BankDoor, DoorConfig, Kind, ServiceAuth};
use svc_bank::errors::Refusal;
use svc_bank::partner::custody::{Freeze, FreezeReading};
use svc_bank::partner::refuse;
use svc_bank::partner::router::Wiring as PartnerWiring;
use svc_bank::ramps::book::ports::{ApprovalMail, DeviceState, MailRequest, TrustedDevices};
use svc_bank::ramps::book::store::{self, SaveInput, SavedOn};
use svc_bank::ramps::book::{approval, fraud, ownership};
use svc_bank::ramps::{self, Settings};
use svc_bank::spaces::ports::{
    DirError, Directory, Ledger, LedgerAccount, LedgerBalance, Lookup, Lookups,
};
use svc_bank::spaces::shared::Terms;
use svc_bank::spaces::space::Rules;
use svc_bank::spaces::{Tables, Wiring as SpacesWiring};
use svc_bank::transfers::ports::{LockState, MemoryIdentity, SecurityLock};
use svc_bank::transfers::step_up::payload_hash;
use svc_bank::transfers::{Approvals, Wiring as TransfersWiring};

use service_kit::http::{Fetch, FetchError, HttpRequest, HttpResponse};
use service_kit::s2s::CallSigner;
use sha2::Sha256;
use support::TestDb;
use svc_bank::ramps::book::customer;
use svc_bank::ramps::book::ports::IdentityHttp;

const SECRET: &str = "a-bank-address-book-db-edge-secret-long-enough";
const INTERNAL: &str = "a-bank-address-book-db-internal-secret-long-ok";
const OPERATOR: &str = "77777777-7777-4777-8777-777777777777";
const APPROVER: &str = "88888888-8888-4888-8888-888888888888";
const MAIL_ID: &str = "55555555-5555-4555-8555-555555555555";
const PROVED_DEVICE: &str = "bbbbbbbb-1111-4111-8111-000000000002";
const ADDRESS: &str = "0x1111111111111111111111111111111111111111";
const ADDR_A: &str = "0x1111111111111111111111111111111111111111";
const ADDR_B: &str = "0x2222222222222222222222222222222222222222";
const ADDR_C: &str = "0x3333333333333333333333333333333333333333";
const SANCTIONS: &str = "*:0x00000000000000000000000000000000000dead1";
const STEPPED: &[&str] = &["bank:read", "bank:write", "trade:withdraw"];
const MINUTE: i64 = 60_000;
const DAY: i64 = 86_400_000;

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

fn set_now(ms: i64) {
    CLOCK.with(|n| n.set(ms));
}

fn hold_now() -> i64 {
    let now = door::system_now().0;
    set_now(now);
    now
}

static USERS: AtomicUsize = AtomicUsize::new(0);

fn fresh() -> String {
    format!(
        "00000000-0000-4000-8000-{:012}",
        USERS.fetch_add(1, Ordering::SeqCst) + 1
    )
}

fn uuid() -> String {
    random_uuid().unwrap()
}

#[derive(Clone)]
struct Registry(Arc<Mutex<Option<Vec<Json>>>>);

fn registry_row(id: &str, networks: &[&str], actions: &[&str]) -> Json {
    Json::obj([
        ("id", Json::str(id)),
        ("kind", Json::str("crypto")),
        ("precision", Json::Number(6.0)),
        (
            "networks",
            Json::Array(
                networks
                    .iter()
                    .map(|n| {
                        Json::obj([
                            ("networkId", Json::str(*n)),
                            ("label", Json::str(format!("TEST {n}"))),
                        ])
                    })
                    .collect(),
            ),
        ),
        (
            "defaultNetworkId",
            networks.first().map_or(Json::Null, |n| Json::str(*n)),
        ),
        (
            "allowedActions",
            Json::Array(actions.iter().map(|a| Json::str(*a)).collect()),
        ),
        ("state", Json::str("active")),
        ("revision", Json::Number(1.0)),
        ("updatedAt", Json::str("2026-10-23T00:00:00.000Z")),
    ])
}

impl Default for Registry {
    fn default() -> Registry {
        Registry(Arc::new(Mutex::new(Some(vec![
            registry_row("USDT", &["erc20", "base"], &["deposit", "withdraw"]),
            registry_row("BTC", &["bitcoin"], &["deposit"]),
        ]))))
    }
}

impl Registry {
    fn set(&self, rows: Option<Vec<Json>>) {
        *self.0.lock().unwrap() = rows;
    }
}

impl Ledger for Registry {
    fn balance(&self, _account: &LedgerAccount) -> Result<Amount, String> {
        Ok(Amount::ZERO)
    }
    fn balances(&self, _owner_type: &str, _owner_id: &str) -> Result<Vec<LedgerBalance>, String> {
        Ok(Vec::new())
    }
    fn assets(&self) -> Result<Vec<Json>, String> {
        self.0
            .lock()
            .unwrap()
            .clone()
            .ok_or_else(|| "ledger timed out".to_owned())
    }
}

#[derive(Clone, Default)]
struct Mailbox(Arc<Mutex<MailState>>);

#[derive(Default)]
struct MailState {
    sent: Vec<MailRequest>,
    refuse: Option<Refusal>,
    mail_id: Option<String>,
}

impl Mailbox {
    fn sent(&self) -> Vec<MailRequest> {
        self.0.lock().unwrap().sent.clone()
    }
    fn token(&self, i: usize) -> String {
        self.sent()[i].token.clone()
    }

    fn refuse_with(&self, r: Option<Refusal>) {
        self.0.lock().unwrap().refuse = r;
    }
    fn answer_id(&self, id: &str) {
        self.0.lock().unwrap().mail_id = Some(id.to_owned());
    }
}

impl ApprovalMail for Mailbox {
    fn send(&self, request: &MailRequest) -> Result<String, Refusal> {
        let mut st = self.0.lock().unwrap();
        if let Some(r) = st.refuse.clone() {
            return Err(r);
        }
        st.sent.push(request.clone());
        Ok(st.mail_id.clone().unwrap_or_else(|| MAIL_ID.to_owned()))
    }
}

type DeviceBook = (BTreeMap<String, DeviceState>, Option<Refusal>);

#[derive(Clone, Default)]
struct Devices(Arc<Mutex<DeviceBook>>);

fn device(live: bool, trusted_by: Option<&str>, check: &str) -> DeviceState {
    DeviceState {
        live,
        trusted_by: trusted_by.map(str::to_owned),
        new_device_check: check.to_owned(),
    }
}

impl Devices {
    fn proved() -> Devices {
        let d = Devices::default();
        d.set(PROVED_DEVICE, device(true, Some("approval"), "on"));
        d
    }
    fn set(&self, id: &str, state: DeviceState) {
        self.0.lock().unwrap().0.insert(id.to_owned(), state);
    }
    fn fail_with(&self, r: Option<Refusal>) {
        self.0.lock().unwrap().1 = r;
    }
}

impl TrustedDevices for Devices {
    fn read(&self, _user_id: &str, device_id: &str) -> Result<DeviceState, Refusal> {
        let st = self.0.lock().unwrap();
        if let Some(r) = st.1.clone() {
            return Err(r);
        }
        Ok(st
            .0
            .get(device_id)
            .cloned()
            .unwrap_or_else(|| device(false, None, "on")))
    }
}

#[derive(Clone)]
struct Lock(Arc<MemoryIdentity>, bool);

impl Default for Lock {
    fn default() -> Lock {
        Lock(Arc::default(), true)
    }
}

impl Lock {
    fn set(&self, user: &str, locked: bool) {
        self.0.set_lock(
            user,
            LockState {
                locked,
                unlocks_at: None,
                self_frozen: false,
            },
        );
    }
    fn fail_with(&self, r: Option<Refusal>) {
        *self.0.lock_failure.lock().unwrap() = r;
    }

    fn unwired() -> Lock {
        Lock(Arc::default(), false)
    }
}

impl SecurityLock for Lock {
    fn read(&self, user_id: &str) -> Result<LockState, Refusal> {
        SecurityLock::read(&*self.0, user_id)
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

impl Desk {
    fn issue(&self, action: &str, fields: &[(String, String)]) -> Vec<(String, Json)> {
        let id = uuid();
        self.0.lock().unwrap().issued.insert(
            id.clone(),
            (action.to_owned(), payload_hash(action, fields)),
        );
        vec![
            ("approvalId".to_owned(), Json::str(id)),
            ("operationId".to_owned(), Json::str(uuid())),
        ]
    }
    fn consumed(&self) -> usize {
        self.0.lock().unwrap().consumed
    }
}

impl Approvals for Desk {
    fn consume(
        &self,
        input: &ConsumeInput<'_>,
        _principal: Option<PrincipalBinding<'_>>,
    ) -> Result<(Consumed, Facts), ConsumeError> {
        let mut st = self.0.lock().unwrap();
        let refused = || ConsumeError::Refused("approval does not match this change".to_owned());
        let (action, hash) = st
            .issued
            .get(input.approval_id)
            .cloned()
            .ok_or_else(refused)?;
        if hash != input.payload_hash
            || input.target_id != action
            || st.used.contains(input.approval_id)
        {
            return Err(refused());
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
                expires_at: Instant(door::system_now().0 + 60_000).iso(),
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

fn owner() -> Settings {
    Settings {
        address_book_cap: Some("5".to_owned()),
        destination_sanctions: Some(SANCTIONS.to_owned()),
        wallet_proof_window_minutes: Some("30".to_owned()),
        wallet_proof_valid_days: Some("180".to_owned()),
        address_approval_link_minutes: Some("30".to_owned()),
        app_env: Some("test".to_owned()),
        node_env: Some("test".to_owned()),
        ..Settings::default()
    }
}

struct Bank {
    door: BankDoor,
    db: TestDb,
    registry: Registry,
    mail: Mailbox,
    devices: Devices,
    lock: Lock,
    desk: Desk,
}

fn door_for(
    db: &TestDb,
    registry: &Registry,
    mail: &Mailbox,
    devices: &Devices,
    lock: &Lock,
    desk: &Desk,
    settings: Settings,
) -> BankDoor {
    let env: BTreeMap<String, String> = [("APP_ENV", "test"), ("NODE_ENV", "test")]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
    let mut transfers = TransfersWiring::none();
    if lock.1 {
        transfers.lock = Box::new(lock.clone());
    }
    transfers.approvals = Box::new(desk.clone());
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
    .with_partner(PartnerWiring {
        partner: None,
        freeze: Box::new(Open),
        custody_layer: "off".to_owned(),
        cash_legs: None,
        pay_in: None,
    })
    .with_spaces(SpacesWiring {
        ledger: Box::new(registry.clone()),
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
    })
    .with_transfers(transfers)
    .with_ramps(ramps::Wiring {
        settings,
        book: ramps::book::Wiring {
            mail: Box::new(mail.clone()),
            devices: Box::new(devices.clone()),
        },
        onramp: ramps::onramp::Wiring::none(),
    })
}

fn bank_with(settings: Settings) -> Option<Bank> {
    let db = TestDb::new_migrated()?;
    let registry = Registry::default();
    let mail = Mailbox::default();
    let devices = Devices::proved();
    let lock = Lock::default();
    let desk = Desk::default();
    let door = door_for(&db, &registry, &mail, &devices, &lock, &desk, settings);
    Some(Bank {
        door,
        db,
        registry,
        mail,
        devices,
        lock,
        desk,
    })
}

fn bank() -> Option<Bank> {
    bank_with(owner())
}

impl Bank {
    fn reopened(&self, settings: Settings) -> BankDoor {
        door_for(
            &self.db,
            &self.registry,
            &self.mail,
            &self.devices,
            &self.lock,
            &self.desk,
            settings,
        )
    }
    fn client(&self) -> postgres::Client {
        self.db.client()
    }
    fn rows(&self, user: &str) -> Vec<store::Destination> {
        store::list(&mut self.client(), user).unwrap()
    }
    fn store_save(
        &self,
        cap: Option<&str>,
        input: &SaveInput<'_>,
    ) -> Result<store::Destination, Refusal> {
        store::save(&self.db.store(), cap, input)
    }
    fn count(&self, q: &str) -> i64 {
        self.db.count(q)
    }

    fn with_lock(&self, lock: &Lock) -> BankDoor {
        door_for(
            &self.db,
            &self.registry,
            &self.mail,
            &self.devices,
            lock,
            &self.desk,
            owner(),
        )
    }
}

fn entry<'a>(user: &'a str, r: &'a str, label: &'a str) -> SaveInput<'a> {
    SaveInput {
        user_id: user,
        asset_id: "USDT",
        network: "erc20",
        r#ref: r,
        tag: None,
        label,
        lookalike_of: None,
        saved_on: SavedOn {
            fam: None,
            dev: None,
        },
    }
}

fn code_of<T: std::fmt::Debug>(r: Result<T, Refusal>) -> String {
    match r {
        Err(Refusal::Bank(e)) => e.row.code.to_owned(),
        Err(Refusal::Trpc(t)) => format!("trpc:{t:?}"),
        other => panic!("expected a bank refusal: {other:?}"),
    }
}

fn person_on(
    user: &str,
    scopes: &[&str],
    fam: Option<&str>,
    dev: Option<&str>,
) -> Vec<(String, String)> {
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
            Json::str("99999999-9999-4999-8999-999999999999"),
        ),
        ("userId".to_owned(), Json::str(user)),
        (
            "expiresAt".to_owned(),
            Json::str("2099-01-01T00:00:00.000Z"),
        ),
    ];
    if let Some(f) = fam {
        fields.push(("fam".to_owned(), Json::str(f)));
    }
    if let Some(d) = dev {
        fields.push(("dev".to_owned(), Json::str(d)));
    }
    let raw = Json::Object(fields).compact();
    let sig = edge::sign(&raw, SECRET, "DE").unwrap();
    vec![
        ("x-intafaced-principal".to_owned(), raw),
        ("x-intafaced-principal-sig".to_owned(), sig),
        ("x-intafaced-region".to_owned(), "DE".to_owned()),
    ]
}

fn person(user: &str, scopes: &[&str]) -> Vec<(String, String)> {
    person_on(user, scopes, None, None)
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
            (_, _) => self.trpc(),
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
        "req-book-db",
        "127.0.0.1",
    );
    Answer(res.status, json::parse(&res.body).unwrap())
}

fn call_as(door: &BankDoor, headers: Vec<(String, String)>, path: &str, input: &Json) -> Answer {
    let body = input.compact();
    send(
        door,
        path,
        (body != "null").then_some(body.as_str()),
        headers,
    )
}

fn call(door: &BankDoor, user: &str, path: &str, input: &Json) -> Answer {
    call_as(door, person(user, STEPPED), path, input)
}

fn call_service(door: &BankDoor, service: &str, path: &str, input: &Json) -> Answer {
    let body = input.compact();
    let headers =
        s2s::legacy_headers(service, INTERNAL, &body, clock().0.div_euclid(1000)).unwrap();
    send(door, path, Some(&body), headers)
}

fn obj(fields: &[(&str, Json)]) -> Json {
    Json::Object(
        fields
            .iter()
            .map(|(k, v)| ((*k).to_owned(), v.clone()))
            .collect(),
    )
}

fn s(v: &str) -> Json {
    Json::str(v)
}

fn text(j: &Json, key: &str) -> String {
    match j.get(key) {
        Some(Json::String(s)) => s.clone(),
        Some(Json::Null) | None => "null".to_owned(),
        Some(other) => other.compact(),
    }
}

fn list_of(j: &Json) -> Vec<Json> {
    match j {
        Json::Array(v) => v.clone(),
        other => panic!("not a list: {}", other.compact()),
    }
}

fn save_on(
    door: &BankDoor,
    user: &str,
    r: &str,
    label: &str,
    fam: Option<&str>,
    dev: Option<&str>,
) -> Answer {
    call_as(
        door,
        person_on(user, STEPPED, fam, dev),
        "ramps.destinations.save",
        &obj(&[
            ("assetId", s("USDT")),
            ("network", s("erc20")),
            ("ref", s(r)),
            ("label", s(label)),
        ]),
    )
}

fn saved(b: &Bank, user: &str) -> String {
    text(
        &save_on(&b.door, user, ADDRESS, "Cold wallet", None, None).ok(),
        "destinationId",
    )
}

fn request_mail(door: &BankDoor, user: &str, id: &str) -> Answer {
    call(
        door,
        user,
        "ramps.destinations.approval.requestMail",
        &obj(&[("destinationId", s(id))]),
    )
}

fn confirm_link(door: &BankDoor, user: &str, token: &str) -> Answer {
    call(
        door,
        user,
        "ramps.destinations.approval.confirmLink",
        &obj(&[("token", s(token))]),
    )
}

fn on_device(
    door: &BankDoor,
    user: &str,
    id: &str,
    fam: Option<&str>,
    dev: Option<&str>,
) -> Answer {
    call_as(
        door,
        person_on(user, STEPPED, fam, dev),
        "ramps.destinations.approval.onDevice",
        &obj(&[("destinationId", s(id))]),
    )
}

fn open_links(b: &Bank, user: &str) -> Vec<(String, String)> {
    approval::open_links(&mut b.client(), user, clock()).unwrap()
}

#[test]
fn refuses_a_link_with_no_owner_lifetime_while_locked_and_for_an_entry_approved_already_mailing_nothing()
 {
    let Some(b) = bank() else { return };
    let u = fresh();
    let id = saved(&b, &u);
    let unset = b.reopened(Settings {
        address_approval_link_minutes: Some(String::new()),
        ..owner()
    });
    assert_eq!(
        request_mail(&unset, &u, &id).code(),
        "bank.address_approval_link_unset"
    );
    assert_eq!(
        code_of(approval::require_link_minutes(Some("10081"))),
        "bank.address_approval_link_unset"
    );
    assert_eq!(
        approval::require_link_minutes(Some("10080")).unwrap(),
        10080
    );

    let v = fresh();
    let other = saved(&b, &v);
    b.lock.set(&v, true);
    assert_eq!(
        request_mail(&b.door, &v, &other).code(),
        "bank.security_locked"
    );
    b.lock.set(&v, false);
    store::approve(&mut b.client(), &v, &other, "link").unwrap();
    assert_eq!(
        request_mail(&b.door, &v, &other).code(),
        "bank.address_approval_not_pending"
    );
    assert!(b.mail.sent().is_empty());
}

#[test]
fn approves_by_the_newest_link_for_the_customer_it_was_sent_to_the_cooling_off_starts_then_and_opening_it_again_changes_nothing()
 {
    let Some(b) = bank() else { return };
    let u = fresh();
    let id = saved(&b, &u);
    request_mail(&b.door, &u, &id).ok();
    let token = b.mail.token(0);
    assert_eq!(
        confirm_link(&b.door, &fresh(), &token).code(),
        "bank.address_approval_link_invalid"
    );
    assert_eq!(
        confirm_link(&b.door, &u, &"A".repeat(43)).code(),
        "bank.address_approval_link_invalid"
    );
    let last = if token.ends_with('A') { "B" } else { "A" };
    let tampered = format!("{}{last}", &token[..token.len() - 1]);
    assert_eq!(
        confirm_link(&b.door, &u, &tampered).code(),
        "bank.address_approval_link_invalid"
    );
    let approved = confirm_link(&b.door, &u, &token).ok();
    assert_eq!(text(&approved, "destinationId"), id);
    assert_eq!(text(&approved, "state"), "cooling");
    assert_eq!(text(&approved, "approvedBy"), "link");
    assert!(open_links(&b, &u).is_empty());
    let again = confirm_link(&b.door, &u, &token).ok();
    assert_eq!(text(&again, "state"), "cooling");
    assert_eq!(text(&again, "approvedBy"), "link");
    assert_eq!(text(&again, "updatedAt"), text(&approved, "updatedAt"));
}

#[test]
fn a_replaced_or_expired_link_approves_nothing_and_says_which_a_new_link_then_works() {
    let Some(b) = bank() else { return };
    let now = hold_now();
    let u = fresh();
    let id = saved(&b, &u);
    request_mail(&b.door, &u, &id).ok();
    request_mail(&b.door, &u, &id).ok();
    let (first, second) = (b.mail.token(0), b.mail.token(1));
    assert_eq!(
        confirm_link(&b.door, &u, &first).code(),
        "bank.address_approval_link_replaced"
    );
    set_now(now + 31 * MINUTE);
    assert_eq!(
        confirm_link(&b.door, &u, &second).code(),
        "bank.address_approval_link_expired"
    );
    assert!(open_links(&b, &u).is_empty());
    assert_eq!(b.rows(&u)[0].state, "pending");
    request_mail(&b.door, &u, &id).ok();
    assert_eq!(
        text(&confirm_link(&b.door, &u, &b.mail.token(2)).ok(), "state"),
        "cooling"
    );
}

#[test]
fn a_link_whose_mail_identity_refused_was_never_sent_so_it_never_works_and_the_one_before_it_still_does()
 {
    let Some(b) = bank() else { return };
    let u = fresh();
    let id = saved(&b, &u);
    request_mail(&b.door, &u, &id).ok();
    b.mail.refuse_with(Some(refuse(
        "bank.address_approval_mail_unavailable",
        "no mail service",
    )));
    assert_eq!(
        request_mail(&b.door, &u, &id).code(),
        "bank.address_approval_mail_unavailable"
    );
    assert_eq!(
        text(&confirm_link(&b.door, &u, &b.mail.token(0)).ok(), "state"),
        "cooling"
    );
}

#[test]
fn refuses_to_approve_by_link_while_the_security_lock_holds_and_the_link_still_works_once_it_ends()
{
    let Some(b) = bank() else { return };
    let u = fresh();
    let id = saved(&b, &u);
    request_mail(&b.door, &u, &id).ok();
    b.lock.set(&u, true);
    assert_eq!(
        confirm_link(&b.door, &u, &b.mail.token(0)).code(),
        "bank.security_locked"
    );
    b.lock.set(&u, false);
    assert_eq!(
        text(&confirm_link(&b.door, &u, &b.mail.token(0)).ok(), "state"),
        "cooling"
    );
}

#[test]
fn two_openings_of_one_link_at_once_both_answer_the_approved_entry_approved_once() {
    let Some(b) = bank() else { return };
    let u = fresh();
    let id = saved(&b, &u);
    request_mail(&b.door, &u, &id).ok();
    let token = b.mail.token(0);
    let (x, y) = std::thread::scope(|sc| {
        let one = sc.spawn(|| confirm_link(&b.door, &u, &token));
        let two = sc.spawn(|| confirm_link(&b.door, &u, &token));
        (one.join().unwrap().ok(), two.join().unwrap().ok())
    });
    for a in [&x, &y] {
        assert_eq!(text(a, "state"), "cooling");
        assert_eq!(text(a, "approvedBy"), "link");
    }
    assert_eq!(text(&y, "updatedAt"), text(&x, "updatedAt"));
}

#[test]
fn a_link_the_bank_failed_to_record_as_mailed_still_works_its_token_only_exists_in_the_mail_identity_took()
 {
    let Some(b) = bank() else { return };
    let u = fresh();
    let id = saved(&b, &u);
    b.mail.answer_id("not-a-uuid");
    let failed = request_mail(&b.door, &u, &id);
    assert_eq!(failed.0, 500, "{}", failed.1.compact());
    assert_eq!(b.mail.sent().len(), 1);
    assert_eq!(
        text(&confirm_link(&b.door, &u, &b.mail.token(0)).ok(), "state"),
        "cooling"
    );
}

#[test]
fn a_link_to_an_address_removed_since_approves_nothing() {
    let Some(b) = bank() else { return };
    let u = fresh();
    let id = saved(&b, &u);
    request_mail(&b.door, &u, &id).ok();
    store::remove(&b.db.store(), &u, &id, &format!("remove:{id}")).unwrap();
    assert_eq!(
        confirm_link(&b.door, &u, &b.mail.token(0)).code(),
        "bank.withdraw_destination_missing"
    );
}

const SIGN_IN_A: &str = "aaaaaaaa-0000-4000-8000-000000000001";
const SIGN_IN_B: &str = "bbbbbbbb-0000-4000-8000-000000000002";
const DEVICE_A: &str = "aaaaaaaa-1111-4111-8111-000000000001";
const DEVICE_B: &str = PROVED_DEVICE;

fn saved_from(b: &Bank, user: &str, fam: Option<&str>, dev: Option<&str>) -> Json {
    save_on(&b.door, user, ADDRESS, "Cold wallet", fam, dev).ok()
}

#[test]
fn refuses_the_device_that_saved_it_even_after_a_refresh_or_a_new_sign_in_there_and_changes_nothing()
 {
    let Some(b) = bank() else { return };
    let u = fresh();
    let id = text(
        &saved_from(&b, &u, Some(SIGN_IN_A), Some(DEVICE_A)),
        "destinationId",
    );
    assert_eq!(
        on_device(&b.door, &u, &id, Some(SIGN_IN_A), Some(DEVICE_A)).code(),
        "bank.address_approval_same_device"
    );
    assert_eq!(
        on_device(&b.door, &u, &id, Some(SIGN_IN_B), Some(DEVICE_A)).code(),
        "bank.address_approval_same_device"
    );
    assert_eq!(
        on_device(&b.door, &u, &id, Some(SIGN_IN_A), None).code(),
        "bank.address_approval_same_device"
    );
    let still = &b.rows(&u)[0];
    assert_eq!(still.state, "pending");
    assert_eq!((still.approved_at, still.approved_by.clone()), (None, None));
    let ok = on_device(&b.door, &u, &id, Some(SIGN_IN_B), Some(DEVICE_B)).ok();
    assert_eq!(
        (text(&ok, "state"), text(&ok, "approvedBy")),
        ("cooling".to_owned(), "device".to_owned())
    );
}

#[test]
fn refuses_when_either_side_names_no_sign_in_unknown_is_never_a_different_device_and_the_emailed_link_still_works()
 {
    let Some(b) = bank() else { return };
    let u = fresh();
    let id = text(&saved_from(&b, &u, None, None), "destinationId");
    assert_eq!(
        on_device(&b.door, &u, &id, Some(SIGN_IN_B), Some(DEVICE_B)).code(),
        "bank.address_approval_device_unknown"
    );
    let v = fresh();
    let other = text(&saved_from(&b, &v, Some(SIGN_IN_A), None), "destinationId");
    assert_eq!(
        on_device(&b.door, &v, &other, None, None).code(),
        "bank.address_approval_device_unknown"
    );
    request_mail(&b.door, &u, &id).ok();
    let ok = confirm_link(&b.door, &u, &b.mail.token(0)).ok();
    assert_eq!(
        (text(&ok, "state"), text(&ok, "approvedBy")),
        ("cooling".to_owned(), "link".to_owned())
    );
}

#[test]
fn refuses_while_the_security_lock_holds_another_customers_entry_and_a_removed_or_missing_one() {
    let Some(b) = bank() else { return };
    let u = fresh();
    let id = text(&saved_from(&b, &u, Some(SIGN_IN_A), None), "destinationId");
    b.lock.set(&u, true);
    assert_eq!(
        on_device(&b.door, &u, &id, Some(SIGN_IN_B), None).code(),
        "bank.security_locked"
    );
    b.lock.set(&u, false);
    let stranger = fresh();
    assert_eq!(
        on_device(&b.door, &stranger, &id, Some(SIGN_IN_B), None).code(),
        "bank.withdraw_destination_missing"
    );
    assert_eq!(
        store::saved_on(&mut b.client(), &stranger, &id).unwrap(),
        None
    );
    store::remove(&b.db.store(), &u, &id, &format!("remove:{id}")).unwrap();
    assert_eq!(
        on_device(&b.door, &u, &id, Some(SIGN_IN_B), None).code(),
        "bank.withdraw_destination_missing"
    );
}

#[test]
fn asks_identity_about_the_approving_device_removed_trusted_only_by_signing_in_or_with_the_check_off_it_refuses()
 {
    let Some(b) = bank() else { return };
    let u = fresh();
    let id = text(
        &saved_from(&b, &u, Some(SIGN_IN_A), Some(DEVICE_A)),
        "destinationId",
    );
    let approve = || on_device(&b.door, &u, &id, Some(SIGN_IN_B), Some(DEVICE_B));
    for state in [
        device(false, Some("approval"), "on"),
        device(true, Some("sign-in"), "on"),
        device(true, Some("approval"), "off"),
        device(false, None, "on"),
    ] {
        b.devices.set(DEVICE_B, state.clone());
        assert_eq!(
            approve().code(),
            "bank.address_approval_device_untrusted",
            "{state:?}"
        );
    }
    b.devices.fail_with(Some(refuse(
        "bank.address_approval_device_unavailable",
        "identity down",
    )));
    assert_eq!(approve().code(), "bank.address_approval_device_unavailable");
    let still = &b.rows(&u)[0];
    assert_eq!(
        (still.state.as_str(), still.approved_by.clone()),
        ("pending", None)
    );
    b.devices.fail_with(None);
    b.devices.set(DEVICE_B, device(true, Some("sign-up"), "on"));
    let ok = approve().ok();
    assert_eq!(
        (text(&ok, "state"), text(&ok, "approvedBy")),
        ("cooling".to_owned(), "device".to_owned())
    );
}

#[test]
fn keeps_only_the_sha256_of_a_token_never_the_token() {
    let Some(b) = bank() else { return };
    let u = fresh();
    let id = text(
        &save_on(&b.door, &u, ADDRESS, "Hash test", None, None).ok(),
        "destinationId",
    );
    request_mail(&b.door, &u, &id).ok();
    let token = b.mail.token(0);
    let rows = b
        .client()
        .query(
            "SELECT token_hash, mail_id::text, row_to_json(l)::text FROM bank.destination_approval_links l WHERE user_id = $1",
            &[&u],
        )
        .unwrap();
    assert_eq!(rows.len(), 1);
    let hash: String = rows[0].get(0);
    let expected: String = Sha256::digest(token.as_bytes())
        .iter()
        .map(|x| format!("{x:02x}"))
        .collect();
    assert_eq!(hash, expected);
    let whole: String = rows[0].get(2);
    assert!(!whole.contains(&token));
    let mail_id: String = rows[0].get(1);
    assert_eq!(mail_id, MAIL_ID);
}

#[derive(Clone)]
struct Answering(Arc<Mutex<Vec<HttpRequest>>>, Option<(u16, String)>);

impl Fetch for Answering {
    fn fetch(&self, req: &HttpRequest) -> Result<HttpResponse, FetchError> {
        self.0.lock().unwrap().push(req.clone());
        match &self.1 {
            Some((status, body)) => Ok(HttpResponse {
                status: *status,
                body: body.clone(),
            }),
            None => Err(FetchError {
                message: "fetch failed".to_owned(),
            }),
        }
    }
}

#[test]
fn a_send_from_a_partner_account_is_refused_while_no_partner_holds_the_money() {
    let Some(b) = bank() else { return };
    let terms = [
        ("assetId", s("USDT")),
        ("networkId", s("base")),
        ("address", s(ADDR_A)),
        ("amount", s("8")),
    ];
    let quote = call(&b.door, &fresh(), "ramps.partnerSend.quote", &obj(&terms));
    assert_eq!(quote.code(), "bank.no_partner_bank");
    let mut start = terms.to_vec();
    start.extend([("requestId", s(&uuid())), ("fee", s("1"))]);
    let start = call(&b.door, &fresh(), "ramps.partnerSend.start", &obj(&start));
    assert_eq!(start.code(), "bank.no_partner_bank");
}

fn mail_request() -> MailRequest {
    MailRequest {
        key: "address-approval:66666666-6666-4666-8666-666666666666:1".to_owned(),
        user_id: "77777777-7777-4777-8777-777777777777".to_owned(),
        token: "A".repeat(43),
        detail: "USDT on erc20, 0x1111...1111".to_owned(),
        expires_at: "2026-10-24T12:00:00.000Z".to_owned(),
    }
}

fn identity_mail(base: &str, answer: Option<(u16, &str)>) -> (IdentityHttp, Answering) {
    let fetch = Answering(
        Arc::new(Mutex::new(Vec::new())),
        answer.map(|(s, b)| (s, b.to_owned())),
    );
    let signer = CallSigner::new(
        "svc-bank",
        "svc-identity",
        "a-bank-approval-mail-test-secret-long-enough",
        None,
    );
    (
        IdentityHttp::new(base, signer, Box::new(fetch.clone())),
        fetch,
    )
}

#[test]
fn maps_identitys_answers_to_a_refusal_the_customer_can_be_told() {
    for (case, status, body, code) in [
        (
            "no mail service",
            503,
            r#"{"code":"identity.mail_unwired"}"#,
            "bank.address_approval_mail_unavailable",
        ),
        (
            "no proved email",
            409,
            r#"{"code":"identity.email_unproved"}"#,
            "bank.address_approval_email_unproved",
        ),
        (
            "an inactive account",
            409,
            r#"{"code":"identity.account_not_active"}"#,
            "bank.address_approval_email_unproved",
        ),
        (
            "a key conflict",
            409,
            r#"{"code":"identity.mail_key_conflict"}"#,
            "bank.address_approval_mail_unavailable",
        ),
        (
            "a server error",
            500,
            "oops",
            "bank.address_approval_mail_unavailable",
        ),
        (
            "an answer with no mail id",
            200,
            r#"{"accepted":true}"#,
            "bank.address_approval_mail_unavailable",
        ),
    ] {
        let (port, _) = identity_mail("http://identity.test", Some((status, body)));
        assert_eq!(code_of(port.send(&mail_request())), code, "{case}");
    }
}

#[test]
fn is_unavailable_when_identity_does_not_answer() {
    let (port, _) = identity_mail("http://identity.test", None);
    assert_eq!(
        code_of(port.send(&mail_request())),
        "bank.address_approval_mail_unavailable"
    );
}

fn book_save<'a>(
    b: &Bank,
    cap: Option<&str>,
    user: &'a str,
    over: impl FnOnce(&mut SaveInput<'a>),
) -> Result<store::Destination, Refusal> {
    let mut input = entry(user, ADDR_A, "Cold wallet");
    input.asset_id = "usdt";
    input.network = "ERC20";
    over(&mut input);
    b.store_save(cap, &input)
}

#[test]
fn records_a_look_alike_confirmation_on_the_new_entry_only_and_refuses_one_that_names_no_entry_id()
{
    let Some(b) = bank() else { return };
    let u = fresh();
    let first = book_save(&b, Some("3"), &u, |_| {}).unwrap();
    assert_eq!(
        (first.lookalike_of.clone(), first.lookalike_confirmed_at),
        (None, None)
    );
    let confirmed = book_save(&b, Some("3"), &u, |i| {
        i.r#ref = ADDR_B;
        i.label = "Checked";
        i.lookalike_of = Some(first.destination_id.clone());
    })
    .unwrap();
    assert_eq!(
        confirmed.lookalike_of.as_deref(),
        Some(first.destination_id.as_str())
    );
    assert!(confirmed.lookalike_confirmed_at.is_some());
    let listed = b.rows(&u);
    let row = |id: &str| listed.iter().find(|r| r.destination_id == id).unwrap();
    assert_eq!(
        row(&confirmed.destination_id).lookalike_of.as_deref(),
        Some(first.destination_id.as_str())
    );
    assert_eq!(row(&first.destination_id).lookalike_confirmed_at, None);
    assert_eq!(
        code_of(book_save(&b, Some("3"), &u, |i| {
            i.r#ref = ADDR_C;
            i.label = "Bad";
            i.lookalike_of = Some("not-an-id".to_owned());
        })),
        "bank.ramp_invalid_destination"
    );
    assert_eq!(b.rows(&u).len(), 2);
}

#[test]
fn renames_without_restarting_the_cooling_clock_refuses_a_taken_label_and_another_customers_entry()
{
    let Some(b) = bank() else { return };
    let u = fresh();
    let one = book_save(&b, Some("3"), &u, |i| i.label = "One").unwrap();
    book_save(&b, Some("3"), &u, |i| {
        i.r#ref = ADDR_B;
        i.label = "Two";
    })
    .unwrap();
    let renamed = store::rename(&mut b.client(), &u, &one.destination_id, "Renamed").unwrap();
    assert_eq!(renamed.label.as_deref(), Some("Renamed"));
    assert_eq!(renamed.updated_at, one.updated_at);
    assert_eq!(
        code_of(store::rename(
            &mut b.client(),
            &u,
            &one.destination_id,
            "TWO"
        )),
        "bank.destination_label_taken"
    );
    assert_eq!(
        code_of(store::rename(
            &mut b.client(),
            &fresh(),
            &one.destination_id,
            "Mine now"
        )),
        "bank.withdraw_destination_missing"
    );
    let rows = b.rows(&u);
    let now = rows
        .iter()
        .find(|d| d.destination_id == one.destination_id)
        .unwrap();
    assert_eq!(now.label.as_deref(), Some("Renamed"));
}

#[test]
fn removes_once_per_idempotency_key_only_the_callers_own_entry_and_the_slot_is_free_again() {
    let Some(b) = bank() else { return };
    let u = fresh();
    let one = book_save(&b, Some("3"), &u, |i| i.label = "One").unwrap();
    let st = b.db.store();
    assert_eq!(
        code_of(store::remove(
            &st,
            &fresh(),
            &one.destination_id,
            "rm-other-0001"
        )),
        "bank.withdraw_destination_missing"
    );
    store::remove(&st, &u, &one.destination_id, "rm-key-0001").unwrap();
    assert_eq!(
        store::remove(&st, &u, &one.destination_id, "rm-key-0001").unwrap(),
        one.destination_id
    );
    assert_eq!(
        code_of(store::remove(&st, &u, &one.destination_id, "rm-key-0002")),
        "bank.withdraw_destination_missing"
    );
    book_save(&b, Some("3"), &u, |i| i.label = "One").unwrap();
}

#[test]
fn lets_two_racing_saves_pass_the_cap_only_once() {
    let Some(b) = bank() else { return };
    let u = fresh();
    let results: Vec<Result<store::Destination, Refusal>> = std::thread::scope(|sc| {
        let racers: Vec<_> = [(ADDR_A, "A"), (ADDR_B, "B"), (ADDR_C, "C")]
            .into_iter()
            .map(|(r, label)| {
                let st = b.db.store();
                let u = u.clone();
                sc.spawn(move || store::save(&st, Some("1"), &entry(&u, r, label)))
            })
            .collect();
        racers.into_iter().map(|h| h.join().unwrap()).collect()
    });
    assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
    let codes: Vec<String> = results
        .into_iter()
        .filter(Result::is_err)
        .map(code_of)
        .collect();
    assert_eq!(
        codes,
        vec!["bank.address_book_full", "bank.address_book_full"]
    );
    assert_eq!(b.rows(&u).len(), 1);
}

const EVM: &str = "0x000000000000000000000000000000000000dEaD";

#[test]
fn refuses_one_flipped_letter_and_assert_persistable_withdraw_destination_says_so_with_its_own_code()
 {
    let flipped = "0x5AAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
    assert!(!store::evm_checksum_matches(flipped));
    assert_eq!(
        code_of(store::assert_persistable("crypto", flipped)),
        "bank.address_checksum_mismatch"
    );
    let Some(b) = bank() else { return };
    assert_eq!(
        call(
            &b.door,
            CUSTOMER,
            "ramps.destinations.save",
            &wallet(flipped, "ethereum")
        )
        .code(),
        "bank.address_checksum_mismatch"
    );
}

const BOOK_ADDRESS: &str = "0xabCDeF0123456789AbcdEf0123456789aBCDEF01";

fn router_owner() -> Settings {
    Settings {
        address_book_cap: Some("2".to_owned()),
        address_approval_link_minutes: None,
        ..owner()
    }
}

fn book_entry(r: &str, label: &str) -> Vec<(&'static str, Json)> {
    vec![
        ("assetId", s("USDT")),
        ("network", s("erc20")),
        ("ref", s(r)),
        ("label", s(label)),
    ]
}

fn with(mut fields: Vec<(&'static str, Json)>, more: &[(&'static str, Json)]) -> Json {
    for (k, v) in more {
        if let Some(slot) = fields.iter_mut().find(|(f, _)| f == k) {
            slot.1 = v.clone();
        } else {
            fields.push((k, v.clone()));
        }
    }
    obj(&fields)
}

fn save_as(door: &BankDoor, user: &str, scopes: &[&str], input: &Json) -> Answer {
    call_as(door, person(user, scopes), "ramps.destinations.save", input)
}

fn list_as(door: &BankDoor, user: &str, scopes: &[&str]) -> Vec<Json> {
    list_of(
        &call_as(
            door,
            person(user, scopes),
            "ramps.destinations.list",
            &Json::Null,
        )
        .ok(),
    )
}

#[test]
fn approves_from_another_trusted_device_read_from_the_access_token_the_saving_one_is_refused_and_a_plain_session_may_not()
 {
    let Some(b) = bank_with(router_owner()) else {
        return;
    };
    let u = fresh();
    let a = (SIGN_IN_A, DEVICE_A);
    let bb = (SIGN_IN_B, PROVED_DEVICE);
    let saved = call_as(
        &b.door,
        person_on(&u, STEPPED, Some(a.0), Some(a.1)),
        "ramps.destinations.save",
        &obj(&book_entry(BOOK_ADDRESS, "From A")),
    )
    .ok();
    let id = text(&saved, "destinationId");
    assert_eq!(
        store::saved_on(&mut b.client(), &u, &id).unwrap(),
        Some(SavedOn {
            fam: Some(a.0.to_owned()),
            dev: Some(a.1.to_owned())
        })
    );
    let same = on_device(&b.door, &u, &id, Some(a.0), Some(a.1));
    assert_eq!(
        (same.trpc(), same.code()),
        (
            "PRECONDITION_FAILED".to_owned(),
            "bank.address_approval_same_device".to_owned()
        )
    );
    assert_eq!(
        on_device(&b.door, &u, &id, None, None).code(),
        "bank.address_approval_device_unknown"
    );
    assert_eq!(
        call_as(
            &b.door,
            person_on(&u, &["bank:read", "bank:write"], Some(bb.0), Some(bb.1)),
            "ramps.destinations.approval.onDevice",
            &obj(&[("destinationId", s(&id))])
        )
        .trpc(),
        "FORBIDDEN"
    );
    assert_eq!(
        call_as(
            &b.door,
            person_on(&u, STEPPED, Some(a.0), Some(a.1)),
            "ramps.destinations.approval.onDevice",
            &obj(&[("destinationId", s(&id)), ("fam", s(bb.0))])
        )
        .trpc(),
        "BAD_REQUEST"
    );
    let approved = on_device(&b.door, &u, &id, Some(bb.0), Some(bb.1)).ok();
    assert_eq!(text(&approved, "destinationId"), id);
    assert_eq!(text(&approved, "state"), "cooling");
    assert_eq!(text(&approved, "approvedBy"), "device");
    assert_ne!(text(&approved, "approvedAt"), "null");
}

#[test]
fn refuses_a_network_the_registry_does_not_list_for_the_asset_and_an_asset_that_cannot_be_withdrawn_saving_nothing()
 {
    let Some(b) = bank_with(router_owner()) else {
        return;
    };
    let u = fresh();
    let before = list_as(&b.door, &u, STEPPED);
    let tron = save_as(
        &b.door,
        &u,
        STEPPED,
        &with(book_entry(BOOK_ADDRESS, "Tron"), &[("network", s("tron"))]),
    );
    assert_eq!(tron.trpc(), "BAD_REQUEST");
    assert!(
        tron.message().contains("USDT is not sent on tron"),
        "{}",
        tron.message()
    );
    assert_eq!(
        save_as(
            &b.door,
            &u,
            STEPPED,
            &with(
                book_entry(BOOK_ADDRESS, "Coins"),
                &[("assetId", s("BTC")), ("network", s("bitcoin"))]
            ),
        )
        .trpc(),
        "BAD_REQUEST"
    );
    assert_eq!(
        Json::Array(list_as(&b.door, &u, STEPPED)).compact(),
        Json::Array(before).compact()
    );
}

#[test]
fn refuses_to_save_while_the_registry_cannot_be_read_and_says_so_rather_than_accepting_any_network()
{
    let Some(b) = bank_with(router_owner()) else {
        return;
    };
    let u = fresh();
    b.registry.set(None);
    assert_eq!(
        save_as(
            &b.door,
            &u,
            STEPPED,
            &obj(&book_entry(BOOK_ADDRESS, "Later"))
        )
        .trpc(),
        "SERVICE_UNAVAILABLE"
    );
    assert_eq!(
        call_as(
            &b.door,
            person(&u, STEPPED),
            "ramps.destinations.networks",
            &Json::Null
        )
        .trpc(),
        "SERVICE_UNAVAILABLE"
    );
    assert_eq!(
        b.count("SELECT count(*) FROM bank.user_withdraw_destinations"),
        0
    );
}

fn lookalike() -> String {
    format!("0xabcd{}ef01", "0".repeat(32))
}

const TAMPERED: &str = "0xAbCDeF0123456789AbcdEf0123456789aBCDEF01";

fn check(door: &BankDoor, user: &str, r: &str) -> String {
    call_as(
        door,
        person(user, &["bank:read"]),
        "ramps.destinations.check",
        &obj(&[("ref", s(r))]),
    )
    .ok()
    .compact()
}

#[test]
fn checks_an_address_before_the_confirmation_a_mismatched_checksum_not_an_address_and_the_saved_entry_it_shows_like()
 {
    let Some(b) = bank() else { return };
    let u = fresh();
    let clean = r#"{"address":"ok","lookalike":null,"fraudListed":false}"#;
    assert_eq!(check(&b.door, &u, BOOK_ADDRESS), clean);
    let saved = save_as(
        &b.door,
        &u,
        &["bank:read", "trade:withdraw"],
        &obj(&book_entry(BOOK_ADDRESS, "Cold wallet")),
    )
    .ok();
    assert_eq!(check(&b.door, &u, &BOOK_ADDRESS.to_lowercase()), clean);
    assert_eq!(
        check(&b.door, &u, TAMPERED),
        r#"{"address":"checksum_mismatch","lookalike":null,"fraudListed":false}"#
    );
    assert_eq!(
        check(&b.door, &u, "0x1234"),
        r#"{"address":"invalid","lookalike":null,"fraudListed":false}"#
    );
    assert_eq!(
        check(&b.door, &u, &format!(" {} ", lookalike())),
        format!(
            r#"{{"address":"ok","lookalike":{{"destinationId":"{}","label":"Cold wallet","refMasked":"0xabCD…EF01"}},"fraudListed":false}}"#,
            text(&saved, "destinationId")
        )
    );
}

#[test]
fn refuses_to_save_a_mismatched_checksum_saving_nothing() {
    let Some(b) = bank() else { return };
    let u = fresh();
    let refused = save_as(
        &b.door,
        &u,
        &["bank:read", "trade:withdraw"],
        &obj(&book_entry(TAMPERED, "Cold wallet")),
    );
    assert_eq!(refused.trpc(), "BAD_REQUEST");
    assert!(
        refused.message().contains("do not match its checksum"),
        "{}",
        refused.message()
    );
    assert!(list_as(&b.door, &u, &["bank:read"]).is_empty());
}

#[test]
fn refuses_a_look_alike_until_the_customer_confirms_they_checked_it_then_saves_it_as_its_own_entry()
{
    let Some(b) = bank() else { return };
    let u = fresh();
    let scopes = ["bank:read", "trade:withdraw"];
    save_as(
        &b.door,
        &u,
        &scopes,
        &obj(&book_entry(BOOK_ADDRESS, "Cold wallet")),
    )
    .ok();
    let near = lookalike();
    for confirm in [None, Some(false)] {
        let mut fields = book_entry(&near, "Look-alike");
        if let Some(c) = confirm {
            fields.push(("confirmLookalike", Json::Bool(c)));
        }
        let refused = save_as(&b.door, &u, &scopes, &obj(&fields));
        assert_eq!(refused.trpc(), "BAD_REQUEST");
        assert!(
            refused
                .message()
                .contains(r#"starts and ends like your saved address "Cold wallet""#),
            "{}",
            refused.message()
        );
    }
    assert_eq!(list_as(&b.door, &u, &scopes).len(), 1);
    let confirmed = save_as(
        &b.door,
        &u,
        &scopes,
        &with(
            book_entry(&near, "Look-alike"),
            &[("confirmLookalike", Json::Bool(true))],
        ),
    )
    .ok();
    assert_eq!(text(&confirmed, "label"), "Look-alike");
    assert_eq!(text(&confirmed, "refMasked"), "0xabcd…ef01");
    assert!(matches!(
        confirmed.get("lookalikeConfirmedAt"),
        Some(Json::String(_))
    ));
    let rows = list_as(&b.door, &u, &scopes);
    let cold = rows
        .iter()
        .find(|r| text(r, "label") == "Cold wallet")
        .unwrap();
    assert_eq!(text(cold, "lookalikeConfirmedAt"), "null");
    assert_eq!(rows.len(), 2);
    let again = save_as(&b.door, &u, &scopes, &obj(&book_entry(&near, "Look-alike"))).ok();
    assert_eq!(
        text(&again, "destinationId"),
        text(&confirmed, "destinationId")
    );
    assert_eq!(
        check(&b.door, &u, &near),
        r#"{"address":"ok","lookalike":null,"fraudListed":false}"#
    );
}

#[test]
fn records_a_look_alike_confirmation_only_from_its_own_check_never_from_what_a_caller_passes_in() {
    let Some(b) = bank() else { return };
    let u = fresh();
    let st = b.db.store();
    let settings = owner();
    let book = customer::Book {
        store: &st,
        ledger: &b.registry,
        lock: &b.lock,
        settings: &settings,
        now: clock(),
    };
    let mut input = entry(&u, BOOK_ADDRESS, "Cold wallet");
    input.lookalike_of = Some("33333333-3333-4333-8333-333333333333".to_owned());
    let plain = customer::save(&book, &input, false).unwrap();
    assert_eq!(text(&plain, "lookalikeConfirmedAt"), "null");
    assert_eq!(
        save_as(
            &b.door,
            &u,
            STEPPED,
            &with(
                book_entry(ADDR_B, "Passed in"),
                &[("lookalikeOf", s("33333333-3333-4333-8333-333333333333"))]
            )
        )
        .trpc(),
        "BAD_REQUEST"
    );
}

const KEY: &str = "ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const WALLET: &str = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";
const STRANGER_KEY: &str = "59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const STRANGER: &str = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";

fn unhex(h: &str) -> Vec<u8> {
    (0..h.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&h[i..i + 2], 16).unwrap())
        .collect()
}

fn sign_with(key: &str, message: &str) -> String {
    let mut joined = format!("\x19Ethereum Signed Message:\n{}", message.len()).into_bytes();
    joined.extend_from_slice(message.as_bytes());
    let digest = Keccak256::digest(&joined);
    let signer = SigningKey::from_slice(&unhex(key)).unwrap();
    let (sig, rec) = signer.sign_prehash_recoverable(&digest);
    let mut out = sig.to_bytes().to_vec();
    out.push(rec.to_byte() + 27);
    format!(
        "0x{}",
        out.iter().map(|x| format!("{x:02x}")).collect::<String>()
    )
}

fn sign(message: &str) -> String {
    sign_with(KEY, message)
}

#[test]
fn needs_bank_write_lists_the_entry_pending_then_verified_and_refuses_an_unknown_proof_as_not_found()
 {
    let Some(b) = bank() else { return };
    let u = fresh();
    let saved = save_as(
        &b.door,
        &u,
        &["bank:read", "trade:withdraw"],
        &obj(&book_entry(WALLET, "TEST private")),
    )
    .ok();
    let id = text(&saved, "destinationId");
    assert_eq!(
        saved.get("ownership").unwrap().compact(),
        r#"{"state":"none","verifiedAt":null,"validUntil":null,"offerExpiresAt":null}"#
    );
    assert_eq!(
        call_as(
            &b.door,
            person(&u, &["bank:read"]),
            "ramps.destinations.ownership.start",
            &obj(&[("destinationId", s(&id))])
        )
        .trpc(),
        "FORBIDDEN"
    );
    let writer = || person(&u, &["bank:read", "bank:write"]);
    let started = call_as(
        &b.door,
        writer(),
        "ramps.destinations.ownership.start",
        &obj(&[("destinationId", s(&id))]),
    )
    .ok();
    let list = list_as(&b.door, &u, &["bank:read"]);
    assert_eq!(text(list[0].get("ownership").unwrap(), "state"), "pending");
    let verify = |proof: &str, sig: &str| {
        call_as(
            &b.door,
            writer(),
            "ramps.destinations.ownership.verify",
            &obj(&[("proofId", s(proof)), ("signature", s(sig))]),
        )
    };
    let bad = verify(&text(&started, "proofId"), "nope");
    assert_eq!(
        (bad.trpc(), bad.code()),
        (
            "BAD_REQUEST".to_owned(),
            "bank.wallet_proof_signature_invalid".to_owned()
        )
    );
    assert_eq!(
        verify(
            "44444444-4444-4444-8444-444444444444",
            &sign(&text(&started, "message"))
        )
        .trpc(),
        "NOT_FOUND"
    );
    let done = verify(
        &text(&started, "proofId"),
        &sign(&text(&started, "message")),
    )
    .ok();
    assert_eq!(text(&done, "destinationId"), id);
    assert_eq!(text(&done, "state"), "verified");
    let row = list_as(&b.door, &u, &["bank:read"]).remove(0);
    let own = row.get("ownership").unwrap();
    assert_eq!(text(own, "state"), "verified");
    assert_eq!(text(own, "verifiedAt"), text(&done, "verifiedAt"));
    assert_eq!(text(own, "validUntil"), text(&done, "validUntil"));
    let renamed = call_as(
        &b.door,
        writer(),
        "ramps.destinations.rename",
        &obj(&[("destinationId", s(&id)), ("label", s("TEST renamed"))]),
    )
    .ok();
    assert_eq!(text(renamed.get("ownership").unwrap(), "state"), "verified");
}

fn at(iso: &str) -> Instant {
    service_kit::time::js_date(iso).unwrap()
}

fn with_low_v(sig: &str) -> String {
    let v = u8::from_str_radix(&sig[130..], 16).unwrap() - 27;
    format!("{}{v:02x}", &sig[..130])
}

#[test]
fn recovers_the_signer_of_an_independent_test_vector_made_with_another_evm_library() {
    let signature = "0x9b3af850907666f6c0672b1a2da3be092826caf4f4b7dc07e779717088a1bd5e43d05c9f345c22e271108a2b31edd49c1c81d6f7036f52d48dcf594961288de21b";
    assert_eq!(
        ownership::recover_personal_sign_address("INTAFACED wallet proof TEST vector", signature)
            .as_deref(),
        Some(WALLET)
    );
    assert_eq!(sign("INTAFACED wallet proof TEST vector"), signature);
}

fn proof(
    status: &str,
    expires: &str,
    verified_at: Option<&str>,
    valid_until: Option<&str>,
) -> ownership::Proof {
    ownership::Proof {
        id: "p".to_owned(),
        user_id: "u".to_owned(),
        destination_id: "d".to_owned(),
        address: WALLET.to_owned(),
        message: "m".to_owned(),
        status: status.to_owned(),
        expires_at: at(expires),
        verified_at: verified_at.map(at),
        valid_until: valid_until.map(at),
        signature: (status == "verified").then(|| "0x".to_owned()),
    }
}

fn pending_p() -> ownership::Proof {
    proof("pending", "2026-10-23T10:30:00Z", None, None)
}

fn verified_p() -> ownership::Proof {
    proof(
        "verified",
        "2026-10-23T10:30:00Z",
        Some("2026-10-23T10:00:00Z"),
        Some("2026-11-01T00:00:00Z"),
    )
}

fn proofs(
    pending: Option<ownership::Proof>,
    verified: Option<ownership::Proof>,
) -> ownership::EntryProofs {
    ownership::EntryProofs { pending, verified }
}

#[test]
fn ignores_a_proof_made_for_another_address_than_the_entry_holds_now() {
    let now = at("2026-10-30T00:00:00Z");
    let upper = format!("0x{}", WALLET[2..].to_uppercase());
    assert_eq!(
        ownership::ownership_of(Some(&proofs(None, Some(verified_p()))), now, Some(&upper)).state,
        "verified"
    );
    assert_eq!(
        ownership::ownership_of(
            Some(&proofs(Some(pending_p()), Some(verified_p()))),
            now,
            Some(ADDR_A)
        )
        .state,
        "none"
    );
}

fn proof_rig(b: &Bank, user: &str, r: &str) -> String {
    set_now(at("2026-10-23T10:00:00.000Z").0);
    let label = format!("TEST {}", &r[r.len() - 4..]);
    b.store_save(Some("5"), &entry(user, r, &label))
        .unwrap()
        .destination_id
}

fn start_proof(door: &BankDoor, user: &str, id: &str) -> Answer {
    call_as(
        door,
        person(user, &["bank:read", "bank:write"]),
        "ramps.destinations.ownership.start",
        &obj(&[("destinationId", s(id))]),
    )
}

fn verify_proof(door: &BankDoor, user: &str, proof: &str, sig: &str) -> Answer {
    call_as(
        door,
        person(user, &["bank:read", "bank:write"]),
        "ramps.destinations.ownership.verify",
        &obj(&[("proofId", s(proof)), ("signature", s(sig))]),
    )
}

fn latest_of(b: &Bank, user: &str, id: &str) -> Option<ownership::EntryProofs> {
    let all = ownership::latest(&mut b.client(), user).unwrap();
    ownership::of(&all, id).cloned()
}

#[test]
fn refuses_another_signer_by_name_and_keeps_the_offer_open_so_the_right_wallet_can_still_sign() {
    let Some(b) = bank() else { return };
    let u = fresh();
    let id = proof_rig(&b, &u, WALLET);
    let started = start_proof(&b.door, &u, &id).ok();
    let (proof_id, message) = (text(&started, "proofId"), text(&started, "message"));
    let wrong = verify_proof(&b.door, &u, &proof_id, &sign_with(STRANGER_KEY, &message));
    assert_eq!(wrong.code(), "bank.wallet_proof_wrong_signer");
    let m = wrong.message();
    let (stranger, wallet) = (
        m.find("0x7099…79c8").unwrap(),
        m.find("0xf39f…2266").unwrap(),
    );
    assert!(stranger < wallet, "{m}");
    assert_eq!(STRANGER, "0x70997970c51812dc3a010c7d01b50e0d17dc79c8");
    assert_eq!(
        latest_of(&b, &u, &id).unwrap().pending.unwrap().status,
        "pending"
    );
    assert_eq!(
        text(
            &verify_proof(&b.door, &u, &proof_id, &sign(&message)).ok(),
            "state"
        ),
        "verified"
    );
}

#[test]
fn refuses_a_signature_of_other_text_and_text_that_is_not_a_signature() {
    let Some(b) = bank() else { return };
    let u = fresh();
    let id = proof_rig(&b, &u, WALLET);
    let proof_id = text(&start_proof(&b.door, &u, &id).ok(), "proofId");
    assert_eq!(
        verify_proof(&b.door, &u, &proof_id, &sign("something else")).code(),
        "bank.wallet_proof_wrong_signer"
    );
    assert_eq!(
        verify_proof(&b.door, &u, &proof_id, "not a signature").code(),
        "bank.wallet_proof_signature_invalid"
    );
}

#[test]
fn refuses_a_signature_that_arrives_after_the_offer_lapsed_even_when_the_offer_was_open_when_the_check_began()
 {
    let Some(b) = bank() else { return };
    let u = fresh();
    let id = proof_rig(&b, &u, WALLET);
    let started = start_proof(&b.door, &u, &id).ok();
    let reads = Cell::new(0);
    let late = || {
        reads.set(reads.get() + 1);
        if reads.get() == 1 {
            at("2026-10-23T10:29:59.990Z")
        } else {
            at("2026-10-23T10:30:00.400Z")
        }
    };
    let refused = ownership::verify(
        &b.db.store(),
        Some("180"),
        &u,
        &text(&started, "proofId"),
        &sign(&text(&started, "message")),
        &late,
    );
    assert_eq!(code_of(refused), "bank.wallet_proof_expired");
    assert_eq!(latest_of(&b, &u, &id).and_then(|l| l.verified), None);
}

#[test]
fn does_not_find_another_customers_entry_or_proof() {
    let Some(b) = bank() else { return };
    let u = fresh();
    let other = fresh();
    let id = proof_rig(&b, &u, WALLET);
    assert_eq!(
        start_proof(&b.door, &other, &id).code(),
        "bank.wallet_proof_not_found"
    );
    let started = start_proof(&b.door, &u, &id).ok();
    assert_eq!(
        verify_proof(
            &b.door,
            &other,
            &text(&started, "proofId"),
            &sign(&text(&started, "message"))
        )
        .code(),
        "bank.wallet_proof_not_found"
    );
}

#[test]
fn refuses_a_proof_whose_entry_was_removed() {
    let Some(b) = bank() else { return };
    let u = fresh();
    let id = proof_rig(&b, &u, WALLET);
    let started = start_proof(&b.door, &u, &id).ok();
    store::remove(&b.db.store(), &u, &id, "rm").unwrap();
    assert_eq!(
        verify_proof(
            &b.door,
            &u,
            &text(&started, "proofId"),
            &sign(&text(&started, "message"))
        )
        .code(),
        "bank.wallet_proof_not_found"
    );
}

#[test]
fn stores_the_offer_pending_verifies_it_once_and_reads_the_latest_proof_per_entry() {
    let Some(b) = bank() else { return };
    let u = fresh();
    let upper = format!("0x{}", WALLET[2..].to_uppercase());
    let id = b
        .store_save(Some("5"), &entry(&u, &upper, "TEST"))
        .unwrap()
        .destination_id;
    let first = start_proof(&b.door, &u, &id).ok();
    assert!(text(&first, "message").contains(&format!("Address: {WALLET}")));
    assert_eq!(
        start_proof(&b.door, &u, &id).ok().compact(),
        first.compact()
    );
    assert_eq!(
        latest_of(&b, &u, &id).unwrap().pending.unwrap().id,
        text(&first, "proofId")
    );
    let done = verify_proof(
        &b.door,
        &u,
        &text(&first, "proofId"),
        &sign(&text(&first, "message")),
    )
    .ok();
    assert_eq!(text(&done, "state"), "verified");
    let stored = latest_of(&b, &u, &id).unwrap();
    assert_eq!(stored.pending, None);
    let held = stored.verified.unwrap();
    assert_eq!(
        (
            held.id.as_str(),
            held.status.as_str(),
            held.address.as_str()
        ),
        (text(&first, "proofId").as_str(), "verified", WALLET)
    );
    assert_eq!(
        held.valid_until.unwrap().0 - held.verified_at.unwrap().0,
        180 * DAY
    );
    assert_eq!(
        verify_proof(
            &b.door,
            &u,
            &text(&first, "proofId"),
            &with_low_v(&sign(&text(&first, "message")))
        )
        .code(),
        "bank.wallet_proof_conflict"
    );
    assert_eq!(latest_of(&b, &u, &id).unwrap().verified.unwrap(), held);
    let again = start_proof(&b.door, &u, &id).ok();
    let both = latest_of(&b, &u, &id).unwrap();
    assert_eq!(
        (both.pending.unwrap().id, both.verified.unwrap().id),
        (text(&again, "proofId"), text(&first, "proofId"))
    );
}

#[test]
fn orders_two_offers_made_in_the_same_instant_by_when_they_were_made_and_marks_none_once_lapsed() {
    let Some(b) = bank() else { return };
    let u = fresh();
    let dest = "77777777-7777-4777-8777-777777777777";
    let offer = |id: &str| {
        b.client()
            .execute(
                "INSERT INTO bank.wallet_ownership_proofs (id, user_id, destination_id, address, message, status, created_at, expires_at) \
                 VALUES ($1::text::uuid, $2, $3::text::uuid, $4, 'm', 'pending', '2026-10-23T10:00:00Z', '2026-10-23T10:01:00Z')",
                &[&id, &u, &dest, &WALLET],
            )
            .unwrap();
    };
    offer("ffffffff-ffff-4fff-8fff-ffffffffffff");
    offer("00000000-0000-4000-8000-00000000000a");
    assert_eq!(
        latest_of(&b, &u, dest).unwrap().pending.unwrap().id,
        "00000000-0000-4000-8000-00000000000a"
    );
    set_now(at("2026-10-23T10:01:00Z").0);
    assert_eq!(
        verify_proof(
            &b.door,
            &u,
            "00000000-0000-4000-8000-00000000000a",
            &sign("m")
        )
        .code(),
        "bank.wallet_proof_expired"
    );
    assert_eq!(latest_of(&b, &u, dest).unwrap().verified, None);
}

#[test]
fn refuses_a_verified_row_without_its_signature_and_an_offer_that_ends_before_it_starts() {
    let Some(b) = bank() else { return };
    let id = "33333333-3333-4333-8333-333333333333";
    let constraint = |sql: &str| {
        b.client()
            .execute(sql, &[&id])
            .unwrap_err()
            .as_db_error()
            .and_then(|d| d.constraint().map(str::to_owned))
            .unwrap_or_default()
    };
    assert_eq!(
        constraint(
            "INSERT INTO bank.wallet_ownership_proofs (id, user_id, destination_id, address, message, status, expires_at, verified_at, valid_until) \
             VALUES ($1::text::uuid, 'u', $1::text::uuid, 'a', 'm', 'verified', now() + interval '1 minute', now(), now())"
        ),
        "wallet_ownership_proofs_verified_ck"
    );
    assert_eq!(
        constraint(
            "INSERT INTO bank.wallet_ownership_proofs (id, user_id, destination_id, address, message, expires_at) \
             VALUES ($1::text::uuid, 'u', $1::text::uuid, 'a', 'm', now() - interval '1 minute')"
        ),
        "wallet_ownership_proofs_window_ck"
    );
}

const OFFICER: &str = OPERATOR;
const LISTED: &str = "0x7e5700000000000000000000000000000000fa1d";
const CLEAN: &str = "0x52908400098527886E0F7030069857D2E4169EE7";
const REASON: &str = "TEST: reported as a scam wallet";
const CUSTOMER: &str = "11111111-1111-4111-8111-111111111111";

fn upper_hex(a: &str) -> String {
    format!("0x{}", a[2..].to_uppercase())
}

fn fraud_bank() -> Option<Bank> {
    let b = bank()?;
    b.registry.set(Some(vec![registry_row(
        "USDT",
        &["ethereum", "base"],
        &["deposit", "withdraw"],
    )]));
    Some(b)
}

fn listing(change: &fraud::Change<'_>, approval: Option<Vec<(String, Json)>>) -> Json {
    let mut fields = vec![
        ("network".to_owned(), s(change.network)),
        ("address".to_owned(), s(change.address)),
        ("listed".to_owned(), Json::Bool(change.listed)),
        (
            "expectedRevision".to_owned(),
            Json::Number(change.expected_revision as f64),
        ),
        ("reason".to_owned(), s(change.reason)),
    ];
    fields.extend(approval.unwrap_or_default());
    Json::Object(fields)
}

fn set_listing(b: &Bank, scopes: &[&str], input: &Json) -> Answer {
    call_as(
        &b.door,
        person(OFFICER, scopes),
        "ops.setDestinationFraudListing",
        input,
    )
}

fn list_change(
    b: &Bank,
    network: &str,
    address: &str,
    listed: bool,
    rev: i64,
    reason: &str,
) -> Answer {
    let change = fraud::Change {
        network,
        address,
        listed,
        expected_revision: rev,
        reason,
    };
    let approval = fraud::fields(&change)
        .ok()
        .map(|f| b.desk.issue(fraud::SET_ACTION, &f));
    set_listing(b, &["admin:compliance"], &listing(&change, approval))
}

fn desk_list(b: &Bank, input: &Json) -> Json {
    call_as(
        &b.door,
        person(OFFICER, &["admin:read"]),
        "ops.destinationFraudList",
        input,
    )
    .ok()
}

fn wallet(r: &str, network: &str) -> Json {
    obj(&[
        ("assetId", s("USDT")),
        ("network", s(network)),
        ("ref", s(r)),
        ("label", Json::str(format!("TEST wallet {}", &uuid()[..8]))),
    ])
}

fn check_on(b: &Bank, r: &str, network: &str) -> Answer {
    call(
        &b.door,
        CUSTOMER,
        "ramps.destinations.check",
        &obj(&[("ref", s(r)), ("network", s(network))]),
    )
}

#[test]
fn a_listed_address_is_refused_by_name_before_anything_is_written_however_its_case_is_typed_on_every_network()
 {
    let Some(b) = fraud_bank() else { return };
    let listed = list_change(&b, "*", &upper_hex(LISTED), true, 0, REASON).ok();
    for (k, v) in [
        ("network", "*"),
        ("address", LISTED),
        ("listed", "true"),
        ("revision", "1"),
        ("approvedBy", APPROVER),
        ("replayed", "false"),
    ] {
        assert_eq!(text(&listed, k), v, "{k}");
    }
    for (r, network) in [(LISTED.to_owned(), "ethereum"), (upper_hex(LISTED), "base")] {
        assert_eq!(text(&check_on(&b, &r, network).ok(), "fraudListed"), "true");
        assert_eq!(
            call(
                &b.door,
                CUSTOMER,
                "ramps.destinations.save",
                &wallet(&r, network)
            )
            .code(),
            "bank.destination_fraud_listed"
        );
    }
    assert_eq!(
        b.count(&format!(
            "SELECT count(*) FROM bank.user_withdraw_destinations WHERE lower(ref) = '{LISTED}'"
        )),
        0
    );
    assert!(list_as(&b.door, CUSTOMER, STEPPED).is_empty());
    assert_eq!(
        text(
            &call(
                &b.door,
                CUSTOMER,
                "ramps.destinations.save",
                &wallet(CLEAN, "ethereum")
            )
            .ok(),
            "refMasked"
        ),
        "0x5290…9EE7"
    );
}

#[test]
fn delisting_is_its_own_approved_change_the_history_keeps_both_newest_first_and_refuses_edits() {
    let Some(b) = fraud_bank() else { return };
    list_change(&b, "*", LISTED, true, 0, REASON).ok();
    list_change(
        &b,
        "*",
        LISTED,
        false,
        1,
        "TEST: report withdrawn after review",
    )
    .ok();
    assert_eq!(b.desk.consumed(), 2);
    assert_eq!(
        text(
            &call(
                &b.door,
                CUSTOMER,
                "ramps.destinations.save",
                &wallet(LISTED, "ethereum")
            )
            .ok(),
            "state"
        ),
        "pending"
    );
    let desk = desk_list(
        &b,
        &obj(&[
            ("limit", Json::Number(50.0)),
            (
                "historyFor",
                obj(&[("network", s("*")), ("address", s(&upper_hex(LISTED)))]),
            ),
            ("historyLimit", Json::Number(10.0)),
        ]),
    );
    let entries = list_of(desk.get("entries").unwrap());
    assert_eq!(entries.len(), 1);
    assert_eq!(
        (
            text(&entries[0], "address"),
            text(&entries[0], "listed"),
            text(&entries[0], "revision")
        ),
        (LISTED.to_owned(), "false".to_owned(), "2".to_owned())
    );
    let history: Vec<[String; 5]> = list_of(desk.get("history").unwrap())
        .iter()
        .map(|h| {
            [
                text(h, "revision"),
                text(h, "listed"),
                text(h, "requestedBy"),
                text(h, "approvedBy"),
                text(h, "changeKey"),
            ]
        })
        .collect();
    let row = |rev: i64, listed: &str| {
        [
            rev.to_string(),
            listed.to_owned(),
            OFFICER.to_owned(),
            APPROVER.to_owned(),
            fraud::change_key("*", LISTED, rev),
        ]
    };
    assert_eq!(history, vec![row(2, "false"), row(1, "true")]);
    for edit in [
        "UPDATE bank.destination_fraud_list_history SET listed = true",
        "DELETE FROM bank.destination_fraud_list_history",
    ] {
        let e = b.client().batch_execute(edit).unwrap_err();
        assert!(format!("{e:?}").contains("append-only"), "{e:?}");
    }
}

#[test]
fn a_retried_change_replays_without_a_second_approval_another_change_on_the_same_revision_conflicts()
 {
    let Some(b) = fraud_bank() else { return };
    list_change(&b, "*", LISTED, true, 0, REASON).ok();
    let retry = fraud::Change {
        network: "*",
        address: LISTED,
        listed: true,
        expected_revision: 0,
        reason: REASON,
    };
    let again = set_listing(&b, &["admin:compliance"], &listing(&retry, None)).ok();
    assert_eq!(
        (text(&again, "revision"), text(&again, "replayed")),
        ("1".to_owned(), "true".to_owned())
    );
    assert_eq!(b.desk.consumed(), 1);
    assert_eq!(
        list_change(&b, "*", LISTED, false, 0, REASON).code(),
        "bank.ops_revision_conflict"
    );
    list_change(
        &b,
        "*",
        LISTED,
        false,
        1,
        "TEST: report withdrawn after review",
    )
    .ok();
    assert_eq!(
        set_listing(&b, &["admin:compliance"], &listing(&retry, None)).code(),
        "bank.ops_revision_conflict"
    );
}

#[test]
fn needs_compliance_and_a_matching_approval_a_short_reason_and_a_read_only_desk_change_nothing() {
    let Some(b) = fraud_bank() else { return };
    let change = fraud::Change {
        network: "*",
        address: LISTED,
        listed: true,
        expected_revision: 0,
        reason: REASON,
    };
    let own = b
        .desk
        .issue(fraud::SET_ACTION, &fraud::fields(&change).unwrap());
    assert_eq!(
        set_listing(&b, &["admin:read"], &listing(&change, Some(own))).trpc(),
        "FORBIDDEN"
    );
    assert_eq!(
        list_change(&b, "*", LISTED, true, 0, "too short").code(),
        "bank.ops_reason_too_short"
    );
    for other in [
        fraud::Change {
            address: CLEAN,
            ..change
        },
        fraud::Change {
            reason: "TEST: some other reason",
            ..change
        },
    ] {
        let wrong = b
            .desk
            .issue(fraud::SET_ACTION, &fraud::fields(&other).unwrap());
        assert_eq!(
            set_listing(&b, &["admin:compliance"], &listing(&change, Some(wrong))).trpc(),
            "PRECONDITION_FAILED"
        );
    }
    assert_eq!(
        b.count("SELECT count(*) FROM bank.destination_fraud_list"),
        0
    );
    assert_eq!(
        b.count("SELECT count(*) FROM bank.destination_fraud_list_history"),
        0
    );
}

#[test]
fn the_history_refuses_a_truncate_as_well_as_edits() {
    let Some(b) = fraud_bank() else { return };
    let e = b
        .client()
        .batch_execute("TRUNCATE bank.destination_fraud_list_history")
        .unwrap_err();
    assert!(format!("{e:?}").contains("append-only"), "{e:?}");
}

#[test]
fn a_list_that_cannot_be_read_refuses_the_save_rather_than_assuming_the_address_is_safe() {
    let Some(broken) = TestDb::new() else { return };
    assert_eq!(
        code_of(fraud::is_listed(
            &mut broken.client(),
            Some("ethereum"),
            CLEAN
        )),
        "bank.destination_fraud_list_unreadable"
    );
}

fn sanctioned(raw: Option<&str>) -> Settings {
    Settings {
        destination_sanctions: raw.map(str::to_owned),
        ..owner()
    }
}

fn eth_save(door: &BankDoor, user: &str, r: &str) -> Answer {
    call(
        door,
        user,
        "ramps.destinations.save",
        &wallet(r, "ethereum"),
    )
}

#[test]
fn refuses_every_save_while_the_owner_setting_is_blank_and_saves_nothing() {
    let Some(b) = fraud_bank() else { return };
    let u = fresh();
    for raw in [None, Some(""), Some("not a list")] {
        let door = b.reopened(sanctioned(raw));
        assert_eq!(
            eth_save(&door, &u, CLEAN).code(),
            "bank.destination_sanctions_unset",
            "{raw:?}"
        );
        assert!(b.rows(&u).is_empty());
    }
}

#[test]
fn refuses_the_check_before_the_confirmation_code_as_the_save_would() {
    let Some(b) = fraud_bank() else { return };
    let u = fresh();
    let door = b.reopened(sanctioned(Some(&format!("ethereum:{LISTED}"))));
    let checked = |door: &BankDoor, r: &str| {
        call(
            door,
            &u,
            "ramps.destinations.check",
            &obj(&[("ref", s(r)), ("network", s("ethereum"))]),
        )
    };
    assert_eq!(
        checked(&door, LISTED).code(),
        "bank.destination_sanctions_listed"
    );
    assert_eq!(text(&checked(&door, CLEAN).ok(), "address"), "ok");
    assert_eq!(
        checked(&b.reopened(sanctioned(None)), CLEAN).code(),
        "bank.destination_sanctions_unset"
    );
}

#[test]
fn refuses_saving_again_an_entry_saved_before_it_was_listed_rather_than_answering_the_replay() {
    let Some(b) = fraud_bank() else { return };
    let u = fresh();
    let first = wallet(LISTED, "ethereum");
    call(&b.door, &u, "ramps.destinations.save", &first).ok();
    let listed = b.reopened(sanctioned(Some(&format!("*:{LISTED}"))));
    assert_eq!(
        call(&listed, &u, "ramps.destinations.save", &first).code(),
        "bank.destination_sanctions_listed"
    );
    assert_eq!(b.rows(&u).len(), 1);
}

const SEND_ADDRESS: &str = "0x52908400098527886E0F7030069857D2E4169EE7";
const SEND_UNLOCKS_AT: &str = "2026-10-25T08:00:00.000Z";
const HOUR: i64 = 3_600_000;

fn send_owner(hours: Option<&str>, sanctions: Option<&str>) -> Settings {
    Settings {
        offramp_cooling_hours: hours.map(str::to_owned),
        destination_sanctions: sanctions.map(str::to_owned),
        ..owner()
    }
}

fn send_bank() -> Option<Bank> {
    let b = bank_with(send_owner(Some("24"), Some(SANCTIONS)))?;
    b.registry.set(Some(vec![registry_row(
        "USDT",
        &["ethereum", "base"],
        &["deposit", "withdraw"],
    )]));
    Some(b)
}

fn send_entry(network: &str, tag: Option<&str>) -> Json {
    let mut fields = vec![
        ("assetId", s("USDT")),
        ("network", s(network)),
        ("ref", s(SEND_ADDRESS)),
        ("label", s("TEST send wallet")),
    ];
    if let Some(t) = tag {
        fields.push(("tag", s(t)));
    }
    obj(&fields)
}

fn ready_entry(b: &Bank, user: &str, network: &str, tag: Option<&str>) -> String {
    let id = text(
        &call(
            &b.door,
            user,
            "ramps.destinations.save",
            &send_entry(network, tag),
        )
        .ok(),
        "destinationId",
    );
    store::approve(&mut b.client(), user, &id, "link").unwrap();
    b.client()
        .execute(
            "UPDATE bank.user_withdraw_destinations SET approved_at = now() - interval '25 hours', \
             updated_at = now() - interval '25 hours' WHERE destination_id = $1::text::uuid",
            &[&id],
        )
        .unwrap();
    id
}

fn sendable(door: &BankDoor, user: &str, asset: &str, network: &str, r: &str) -> Answer {
    call_service(
        door,
        "svc-pay",
        "ramps.destinations.sendable",
        &obj(&[
            ("userId", s(user)),
            ("assetId", s(asset)),
            ("network", s(network)),
            ("ref", s(r)),
        ]),
    )
}

fn ask(door: &BankDoor, user: &str) -> Answer {
    sendable(door, user, "USDT", "ethereum", SEND_ADDRESS)
}

fn answer_of(state: &str, id: Option<&str>, ends: Option<&str>) -> String {
    obj(&[
        ("state", s(state)),
        ("destinationId", id.map_or(Json::Null, Json::str)),
        ("coolingOffEndsAt", ends.map_or(Json::Null, Json::str)),
    ])
    .compact()
}

#[test]
fn answers_ready_for_a_saved_approved_entry_past_its_cooling_off_on_that_network_whatever_the_letter_case()
 {
    let Some(b) = send_bank() else { return };
    let u = fresh();
    let id = ready_entry(&b, &u, "ethereum", None);
    assert_eq!(
        ask(&b.door, &u).ok().compact(),
        answer_of("ready", Some(&id), None)
    );
    let lower = sendable(
        &b.door,
        &u,
        "usdt",
        "ethereum",
        &SEND_ADDRESS.to_lowercase(),
    )
    .ok();
    assert_eq!(
        (text(&lower, "state"), text(&lower, "destinationId")),
        ("ready".to_owned(), id)
    );
}

#[test]
fn answers_other_network_when_the_address_is_saved_for_the_asset_only_on_another_network() {
    let Some(b) = send_bank() else { return };
    let u = fresh();
    ready_entry(&b, &u, "ethereum", None);
    assert_eq!(
        sendable(&b.door, &u, "USDT", "base", SEND_ADDRESS)
            .ok()
            .compact(),
        answer_of("other_network", None, None)
    );
}

#[test]
fn answers_not_saved_for_an_address_not_in_the_book_another_asset_or_another_person() {
    let Some(b) = send_bank() else { return };
    let u = fresh();
    ready_entry(&b, &u, "ethereum", None);
    let not_saved = answer_of("not_saved", None, None);
    assert_eq!(
        sendable(&b.door, &u, "USDT", "ethereum", EVM)
            .ok()
            .compact(),
        not_saved
    );
    assert_eq!(
        sendable(&b.door, &u, "ETH", "ethereum", SEND_ADDRESS)
            .ok()
            .compact(),
        not_saved
    );
    assert_eq!(ask(&b.door, &fresh()).ok().compact(), not_saved);
}

#[test]
fn answers_approval_pending_for_a_saved_entry_not_approved_yet() {
    let Some(b) = send_bank() else { return };
    let u = fresh();
    call(
        &b.door,
        &u,
        "ramps.destinations.save",
        &send_entry("ethereum", None),
    )
    .ok();
    assert_eq!(text(&ask(&b.door, &u).ok(), "state"), "approval_pending");
}

#[test]
fn answers_cooling_with_its_end_inside_the_cooling_off_and_cooling_unset_when_none_is_published() {
    let Some(b) = send_bank() else { return };
    let u = fresh();
    let id = text(
        &call(
            &b.door,
            &u,
            "ramps.destinations.save",
            &send_entry("ethereum", None),
        )
        .ok(),
        "destinationId",
    );
    let approved = store::approve(&mut b.client(), &u, &id, "link").unwrap();
    let ends = Instant(approved.updated_at.0 + 24 * HOUR).iso();
    assert_eq!(
        ask(&b.door, &u).ok().compact(),
        answer_of("cooling", Some(&id), Some(&ends))
    );
    let v = fresh();
    ready_entry(&b, &v, "ethereum", None);
    let unset = b.reopened(send_owner(Some(""), Some(SANCTIONS)));
    assert_eq!(text(&ask(&unset, &v).ok(), "state"), "cooling_unset");
}

#[test]
fn answers_locked_while_the_security_lock_holds_and_refuses_when_the_lock_cannot_be_read() {
    let Some(b) = send_bank() else { return };
    let u = fresh();
    ready_entry(&b, &u, "ethereum", None);
    b.lock.0.set_lock(
        &u,
        LockState {
            locked: true,
            unlocks_at: Some(SEND_UNLOCKS_AT.to_owned()),
            self_frozen: false,
        },
    );
    assert_eq!(text(&ask(&b.door, &u).ok(), "state"), "locked");
    b.lock.fail_with(Some(refuse(
        "bank.security_lock_unavailable",
        "identity is down",
    )));
    assert_eq!(ask(&b.door, &u).code(), "bank.security_lock_unavailable");
}

#[test]
fn answers_blocked_for_a_saved_ready_entry_whose_address_is_put_on_the_fraud_list_afterwards() {
    let Some(b) = send_bank() else { return };
    let u = fresh();
    let id = ready_entry(&b, &u, "ethereum", None);
    list_change(&b, "*", SEND_ADDRESS, true, 0, REASON).ok();
    let a = ask(&b.door, &u).ok();
    assert_eq!(
        (text(&a, "state"), text(&a, "destinationId")),
        ("blocked".to_owned(), id)
    );
}

#[test]
fn answers_blocked_for_a_saved_ready_entry_whose_address_is_sanctioned_afterwards() {
    let Some(b) = send_bank() else { return };
    let u = fresh();
    let id = ready_entry(&b, &u, "ethereum", None);
    let listed = b.reopened(send_owner(
        Some("24"),
        Some(&format!("ethereum:{}", SEND_ADDRESS.to_lowercase())),
    ));
    let a = ask(&listed, &u).ok();
    assert_eq!(
        (text(&a, "state"), text(&a, "destinationId")),
        ("blocked".to_owned(), id)
    );
}

#[test]
fn answers_blocked_for_a_saved_ready_entry_once_the_sanctions_list_is_unset_nothing_is_screened_so_nothing_is_sent()
 {
    let Some(b) = send_bank() else { return };
    let u = fresh();
    let id = ready_entry(&b, &u, "ethereum", None);
    let unset = b.reopened(send_owner(Some("24"), None));
    let a = ask(&unset, &u).ok();
    assert_eq!(
        (text(&a, "state"), text(&a, "destinationId")),
        ("blocked".to_owned(), id)
    );
}

#[test]
fn never_answers_ready_for_a_removed_entry() {
    let Some(b) = send_bank() else { return };
    let u = fresh();
    let id = ready_entry(&b, &u, "ethereum", None);
    call(
        &b.door,
        &u,
        "ramps.destinations.remove",
        &obj(&[
            ("destinationId", s(&id)),
            ("idempotencyKey", Json::str(format!("remove:{id}"))),
        ]),
    )
    .ok();
    assert_eq!(text(&ask(&b.door, &u).ok(), "state"), "not_saved");
}

const LOCK_USER: &str = CUSTOMER;
const LOCK_OTHER: &str = "44444444-4444-4444-8444-444444444444";
const UNLOCKS_AT: &str = "2026-10-25T08:00:00.000Z";

fn lock_state(locked: bool, self_frozen: bool) -> LockState {
    LockState {
        locked,
        unlocks_at: locked.then(|| UNLOCKS_AT.to_owned()),
        self_frozen,
    }
}

fn lock_entry() -> Json {
    obj(&book_entry(BOOK_ADDRESS, "TEST cold wallet"))
}

fn lock_bank() -> Option<Bank> {
    bank_with(send_owner(Some("24"), Some(SANCTIONS)))
}

#[test]
fn refuses_adding_an_address_and_the_book_is_unchanged() {
    let Some(b) = lock_bank() else { return };
    b.lock.0.set_lock(LOCK_USER, lock_state(true, false));
    assert_eq!(
        call(&b.door, LOCK_USER, "ramps.destinations.save", &lock_entry()).code(),
        "bank.security_locked"
    );
    assert_eq!(
        call(
            &b.door,
            LOCK_USER,
            "ramps.destinations.check",
            &obj(&[("ref", s(BOOK_ADDRESS))])
        )
        .code(),
        "bank.security_locked"
    );
    assert!(b.rows(LOCK_USER).is_empty());
}

#[test]
fn refuses_adding_an_address_while_the_owner_froze_the_account_and_the_book_is_unchanged() {
    let Some(b) = lock_bank() else { return };
    b.lock.0.set_lock(LOCK_USER, lock_state(false, true));
    assert_eq!(
        call(&b.door, LOCK_USER, "ramps.destinations.save", &lock_entry()).code(),
        "bank.account_frozen_self"
    );
    assert!(b.rows(LOCK_USER).is_empty());
}

#[test]
fn refuses_every_change_when_identity_cannot_be_read_and_stores_nothing() {
    let Some(b) = lock_bank() else { return };
    b.lock.fail_with(Some(refuse(
        "bank.security_lock_unavailable",
        "identity is down",
    )));
    assert_eq!(
        call(&b.door, LOCK_USER, "ramps.destinations.save", &lock_entry()).code(),
        "bank.security_lock_unavailable"
    );
    assert!(b.rows(LOCK_USER).is_empty());
}

#[test]
fn refuses_every_change_on_a_deployment_that_cannot_read_the_lock() {
    let Some(b) = lock_bank() else { return };
    let door = b.with_lock(&Lock::unwired());
    assert_eq!(
        call(&door, LOCK_USER, "ramps.destinations.save", &lock_entry()).code(),
        "bank.security_lock_unset"
    );
    assert!(b.rows(LOCK_USER).is_empty());
}

#[test]
fn reads_the_lock_of_the_caller_not_of_anyone_else() {
    let Some(b) = lock_bank() else { return };
    b.lock.0.set_lock(LOCK_OTHER, lock_state(true, false));
    let saved = call(&b.door, LOCK_USER, "ramps.destinations.save", &lock_entry()).ok();
    assert_eq!(text(&saved, "label"), "TEST cold wallet");
    let asked = b.lock.0.asked();
    assert!(
        !asked.is_empty() && asked.iter().all(|u| u == LOCK_USER),
        "{asked:?}"
    );
}

fn readiness(door: &BankDoor, user: &str, id: &str) -> Answer {
    call(
        door,
        user,
        "ramps.destinations.readiness",
        &obj(&[("destinationId", s(id))]),
    )
}

fn approved_entry(b: &Bank, ago_hours: i64) -> String {
    let id = text(
        &call(&b.door, LOCK_USER, "ramps.destinations.save", &lock_entry()).ok(),
        "destinationId",
    );
    store::approve(&mut b.client(), LOCK_USER, &id, "link").unwrap();
    b.client()
        .execute(
            "UPDATE bank.user_withdraw_destinations SET approved_at = approved_at - make_interval(hours => $2::int4), \
             updated_at = updated_at - make_interval(hours => $2::int4) WHERE destination_id = $1::text::uuid",
            &[&id, &i32::try_from(ago_hours).unwrap()],
        )
        .unwrap();
    id
}

#[test]
fn says_ready_once_the_cooling_off_has_ended() {
    let Some(b) = lock_bank() else { return };
    let id = approved_entry(&b, 25);
    assert_eq!(
        text(&readiness(&b.door, LOCK_USER, &id).ok(), "state"),
        "ready"
    );
}

#[test]
fn reads_a_self_frozen_account_as_locked_with_no_end_so_the_address_is_not_ready() {
    let Some(b) = lock_bank() else { return };
    let id = approved_entry(&b, 25);
    b.lock.0.set_lock(LOCK_USER, lock_state(false, true));
    let a = readiness(&b.door, LOCK_USER, &id).ok();
    assert_eq!(
        (text(&a, "state"), text(&a, "lockUnlocksAt")),
        ("locked".to_owned(), "null".to_owned())
    );
}

#[test]
fn does_not_answer_for_an_address_that_is_someone_elses_or_not_in_the_book() {
    let Some(b) = lock_bank() else { return };
    let id = approved_entry(&b, 0);
    assert_eq!(
        readiness(&b.door, LOCK_OTHER, &id).code(),
        "bank.withdraw_destination_missing"
    );
    assert_eq!(
        readiness(&b.door, LOCK_USER, &uuid()).code(),
        "bank.withdraw_destination_missing"
    );
}
