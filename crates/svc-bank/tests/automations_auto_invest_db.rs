#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    reason = "a test: a failure is the point"
)]

use crate::support;

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use service_kit::approvals::random_uuid;
use service_kit::edge;
use service_kit::http::{Fetch, FetchError, HttpRequest, HttpResponse};
use service_kit::json::{self, Json};
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::s2s::{self, CallSigner, system_seconds};
use service_kit::s2s_verify::{self, BodyBind, Incoming};
use service_kit::server::Request;
use service_kit::time::{Instant, js_date};
use svc_bank::automations::auto_invest::service::{
    self as ai, Capture, RoundUpAsk, RoundUpOutcome, Rule,
};
use svc_bank::automations::auto_invest::{self, Wiring as AutoInvestWiring};
use svc_bank::automations::{Deps, Wiring as AutomationsWiring};
use svc_bank::door::{self, BankDoor, DoorConfig, Kind, ServiceAuth};
use svc_bank::earn::{self, service as earn_service};
use svc_bank::errors::Refusal;
use svc_bank::partner::custody::{Freeze, FreezeReading};
use svc_bank::partner::router::Wiring as PartnerWiring;
use svc_bank::partner::{AccountRef, TestPartner};
use svc_bank::spaces::ports::{
    DirError, Directory, Ledger, LedgerAccount, LedgerBalance, LedgerTx, Lookup, Lookups,
    PostFailure, TxEntry,
};
use svc_bank::spaces::shared::Terms;
use svc_bank::spaces::space::{self, Rules};
use svc_bank::spaces::{Tables, Wiring as SpacesWiring};
use svc_bank::transfers::Wiring as TransfersWiring;

use support::TestDb;

const SECRET: &str = "a-bank-auto-invest-db-edge-secret-long-ok";
const INTERNAL: &str = "a-bank-auto-invest-db-internal-secret-long";
const USER_A: &str = "11111111-1111-4111-8111-111111111111";
const USER_B: &str = "22222222-2222-4222-8222-222222222222";
const RW: &[&str] = &["bank:read", "bank:write"];

fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

fn uuid() -> String {
    random_uuid().unwrap()
}

fn at(iso: &str) -> Instant {
    js_date(iso).unwrap()
}

fn now() -> Instant {
    door::system_now()
}

type Acct = (String, String, String, String, String);

fn acct(a: &LedgerAccount) -> Acct {
    (
        a.owner_type.to_owned(),
        a.owner_id.clone(),
        a.asset_id.clone(),
        a.kind.to_owned(),
        a.purpose.clone().unwrap_or_default(),
    )
}

fn acct_of(j: &Json) -> Acct {
    let f = |k: &str| match j.get(k) {
        Some(Json::String(s)) => s.clone(),
        _ => String::new(),
    };
    (
        f("ownerType"),
        f("ownerId"),
        f("assetId"),
        f("kind"),
        f("purpose"),
    )
}

fn main_of(user: &str, asset: &str) -> Acct {
    acct(&LedgerAccount::user_available(user, asset))
}

fn acct_id(a: &Acct) -> String {
    format!("acct:{}:{}:{}:{}:{}", a.0, a.1, a.2, a.3, a.4)
}

fn field(j: &Json, k: &str) -> String {
    match j.get(k) {
        Some(Json::String(v)) => v.clone(),
        other => panic!("{k}: {other:?}"),
    }
}

#[derive(Clone, Default)]
enum Mode {
    #[default]
    Books,
    Down,
    Answers(LedgerTx),
}

#[derive(Default)]
struct BookState {
    balances: BTreeMap<Acct, Amount>,
    journal: Vec<(String, String, LedgerTx)>,
    mode: Mode,
    funded: Amount,
}

#[derive(Clone, Default)]
struct Book(Arc<Mutex<BookState>>);

impl Book {
    fn fund(&self, user: &str, asset: &str, amount: &str) {
        let mut st = self.0.lock().unwrap();
        *st.balances.entry(main_of(user, asset)).or_default() += amt(amount);
        st.funded += amt(amount);
    }
    fn spend(&self, user: &str, asset: &str, amount: &str) {
        let mut st = self.0.lock().unwrap();
        *st.balances.entry(main_of(user, asset)).or_default() -= amt(amount);
        st.funded -= amt(amount);
    }
    fn of(&self, a: &Acct) -> Amount {
        self.0
            .lock()
            .unwrap()
            .balances
            .get(a)
            .copied()
            .unwrap_or(Amount::ZERO)
    }
    fn main(&self, user: &str, asset: &str) -> String {
        format_amount(self.of(&main_of(user, asset)))
    }
    fn space(&self, space: &str) -> String {
        format_amount(self.of(&acct(&LedgerAccount::sub_account_available(space, "USDT"))))
    }
    fn len(&self) -> usize {
        self.0.lock().unwrap().journal.len()
    }
    fn mode(&self, m: Mode) {
        self.0.lock().unwrap().mode = m;
    }
    fn reconciles(&self) {
        let st = self.0.lock().unwrap();
        assert_eq!(st.balances.values().sum::<Amount>(), st.funded);
        assert!(st.balances.values().all(|v| *v >= Amount::ZERO));
    }
}

fn legs(recipe: &str, input: &Json) -> (Acct, Acct, Amount, String) {
    let a = amt(&field(input, "amount"));
    match recipe {
        "earnDeposit" => {
            let (pos, user, asset) = (
                field(input, "positionId"),
                field(input, "userId"),
                field(input, "assetId"),
            );
            (
                main_of(&user, &asset),
                acct(&LedgerAccount::earn_stake(&user, &asset, &pos)),
                a,
                format!("bank.earn.deposit:{pos}"),
            )
        }
        "bankTransfer" => {
            let key = format!(
                "bank.transfer.{}:{}:{}",
                field(input, "keySpace"),
                field(input, "transferId"),
                input.get("occurrence").unwrap().compact()
            );
            (
                acct_of(input.get("from").unwrap()),
                acct_of(input.get("to").unwrap()),
                a,
                key,
            )
        }
        other => panic!("the bank posts no {other} in part auto_invest"),
    }
}

impl Ledger for Book {
    fn balance(&self, a: &LedgerAccount) -> Result<Amount, String> {
        Ok(self.of(&acct(a)))
    }
    fn balances(&self, owner_type: &str, owner: &str) -> Result<Vec<LedgerBalance>, String> {
        Ok(self
            .0
            .lock()
            .unwrap()
            .balances
            .iter()
            .filter(|(k, _)| k.0 == owner_type && k.1 == owner)
            .map(|(k, v)| LedgerBalance {
                asset_id: k.2.clone(),
                kind: k.3.clone(),
                purpose: k.4.clone(),
                amount: *v,
            })
            .collect())
    }
    fn assets(&self) -> Result<Vec<Json>, String> {
        Err("no registry".to_owned())
    }
    fn account_id(&self, a: &LedgerAccount) -> Result<String, String> {
        Ok(acct_id(&acct(a)))
    }
    fn tx_by_id(&self, tx_id: &str) -> Result<Option<LedgerTx>, String> {
        Ok(self
            .0
            .lock()
            .unwrap()
            .journal
            .iter()
            .find(|(_, _, t)| t.id == tx_id)
            .map(|(_, _, t)| t.clone()))
    }
    fn tx_by_key(&self, key: &str) -> Result<Option<LedgerTx>, String> {
        Ok(self
            .0
            .lock()
            .unwrap()
            .journal
            .iter()
            .find(|(k, _, _)| k == key)
            .map(|(_, _, t)| t.clone()))
    }
    fn post_recipe(&self, recipe: &str, input: &Json, key: &str) -> Result<LedgerTx, PostFailure> {
        let mut st = self.0.lock().unwrap();
        match st.mode.clone() {
            Mode::Books => {}
            Mode::Down => return Err(PostFailure::Unknown("socket hang up".to_owned())),
            Mode::Answers(tx) => return Ok(tx),
        }
        let (from, to, a, want) = legs(recipe, input);
        assert_eq!(key, want, "the recipe's own key");
        if let Some((_, _, t)) = st.journal.iter().find(|(k, _, _)| k == key) {
            return Ok(t.clone());
        }
        if st.balances.get(&from).copied().unwrap_or(Amount::ZERO) < a {
            return Err(PostFailure::Coded {
                code: "ledger.insufficient_funds".to_owned(),
                message: format!("Insufficient {}", from.2),
                attempts: 2,
            });
        }
        *st.balances.entry(from.clone()).or_default() -= a;
        *st.balances.entry(to.clone()).or_default() += a;
        let tx = LedgerTx {
            key: key.to_owned(),
            id: format!("tx-{}", st.journal.len() + 1),
            posted_at: now(),
            entries: vec![
                TxEntry {
                    account_id: acct_id(&from),
                    asset_id: from.2.clone(),
                    direction: "credit".to_owned(),
                    amount: a,
                },
                TxEntry {
                    account_id: acct_id(&to),
                    asset_id: to.2.clone(),
                    direction: "debit".to_owned(),
                    amount: a,
                },
            ],
        };
        st.journal
            .push((key.to_owned(), recipe.to_owned(), tx.clone()));
        Ok(tx)
    }
}

#[derive(Clone, Copy)]
enum Fill {
    Receive(Option<Amount>),
    Insufficient,
    Lost,
    NoRate,
}

struct Convert {
    book: Book,
    fill: Fill,
    calls: Arc<AtomicUsize>,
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

struct Bank {
    door: BankDoor,
    db: TestDb,
    ledger: Book,
}

fn door_for(db: &TestDb, b: &Book, w: AutoInvestWiring) -> BankDoor {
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
        now: door::system_now,
        store: db.store(),
    })
    .unwrap()
    .with_partner(PartnerWiring {
        partner: Some(TestPartner::new().unwrap()),
        freeze: Box::new(Open),
        custody_layer: "on".to_owned(),
        cash_legs: None,
        pay_in: None,
    })
    .with_spaces(SpacesWiring {
        ledger: Box::new(b.clone()),
        directory: Box::new(NoPeople),
        lookups: Lookups::default(),
        rules: Rules {
            space_limit: Some("5".to_owned()),
            unlock_wait_hours: Some("24".to_owned()),
        },
        terms: Terms {
            invite_minutes: None,
            people_cap: None,
            card_programme: ("card-sim".to_owned(), true),
        },
        tables: Tables { currencies: None },
    })
    .with_transfers(TransfersWiring::none())
    .with_earn(earn::Settings {
        native_asset_id: "IFC".to_owned(),
        interest_accrual: true,
    })
    .with_automations(AutomationsWiring {
        auto_invest: w,
        ..AutomationsWiring::none()
    })
}

fn bank() -> Option<Bank> {
    let db = TestDb::new_migrated()?;
    let ledger = Book::default();
    let door = door_for(&db, &ledger, AutoInvestWiring { enabled: true });
    Some(Bank { door, db, ledger })
}

fn bank_with(w: impl FnOnce(&Book, &Arc<AtomicUsize>) -> AutoInvestWiring) -> Option<Bank> {
    let db = TestDb::new_migrated()?;
    let ledger = Book::default();
    let calls = Arc::new(AtomicUsize::new(0));
    let door = door_for(&db, &ledger, w(&ledger, &calls));
    Some(Bank {
        door,
        db,
        ledger,
    })
}

impl Bank {
    fn rewire(&mut self, w: AutoInvestWiring) {
        self.door = door_for(&self.db, &self.ledger, w);
    }
    fn svc<T>(&self, at_: Option<Instant>, f: impl FnOnce(&Deps<'_>) -> T) -> T {
        self.door.automations_deps(at_.unwrap_or_else(now), f)
    }
    fn sql(&self, q: &str) {
        self.db.client().batch_execute(q).unwrap();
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
    fn pool(&self, asset: &str, min: &str) -> String {
        let id = uuid();
        self.door
            .earn_deps(now(), |d| {
                earn_service::create_pool(
                    d,
                    &earn_service::NewPool {
                        id: id.clone(),
                        asset_id: asset.to_owned(),
                        kind: "flexible".to_owned(),
                        name: format!("TEST {id}"),
                        apr_bps: 100,
                        term_days: None,
                        min_deposit: amt(min),
                        unbonding_days: None,
                    },
                )
            })
            .unwrap()
            .id
    }
    fn capture(
        &self,
        user: &str,
        auth: &str,
        captured: &str,
        partner_held: bool,
    ) -> RoundUpOutcome {
        self.svc(None, |d| {
            ai::apply_round_up(
                d,
                &Capture {
                    user_id: user,
                    asset_id: "USDT",
                    authorization_id: auth,
                    captured: amt(captured),
                    partner_held,
                },
            )
        })
        .unwrap()
    }
    fn card_capture(&self, user: &str, captured: &str) -> RoundUpOutcome {
        self.ledger.spend(user, "USDT", captured);
        self.capture(user, &uuid(), captured, false)
    }
    fn space(&self, user: &str, name: &str, asset: &str) -> String {
        let id = uuid();
        self.db
            .client()
            .execute(
                "INSERT INTO bank.spaces (id, user_id, asset_id, kind, name) VALUES ($1::text::uuid, $2, $3, 'named', $4)",
                &[&id, &user, &asset, &name],
            )
            .unwrap();
        id
    }
    fn primary(&self, user: &str) -> String {
        space::with(&self.db.store(), |c| space::ensure_primary(c, user, "USDT"))
            .unwrap()
            .id
    }
    fn archive(&self, id: &str) {
        space::archive(&self.db.store(), id).unwrap();
    }
    fn unarchive(&self, id: &str) {
        self.sql(&format!(
            "UPDATE bank.spaces SET archived_at = NULL WHERE id = '{id}'"
        ));
    }
    fn partner(&self) -> &TestPartner {
        self.door.partner().partner.as_ref().unwrap()
    }
    fn at_partner(&self, user: &str, space: Option<&str>) -> String {
        let account = AccountRef {
            user_id: user.to_owned(),
            asset_id: "USDT".to_owned(),
            space_id: space.map(str::to_owned),
        };
        self.partner()
            .lock()
            .report(&account, now())
            .amount
            .map_or("none".to_owned(), format_amount)
    }
}

fn code(r: &Refusal) -> String {
    earn::code_of(r).map_or_else(|| earn::message_of(r), str::to_owned)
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
        Some(Kind::Mutation) => ("POST", format!("/trpc/{path}"), input.to_owned()),
        None => ("POST", path.to_owned(), input.to_owned()),
    };
    headers.push(("content-type".to_owned(), "application/json".to_owned()));
    let res = door.handle_from(
        &Request {
            method,
            url: &url,
            headers: &headers,
            body: &body,
        },
        "req-auto-invest-db",
        "127.0.0.1",
    );
    Answer(res.status, json::parse(&res.body).unwrap())
}

fn call(b: &Bank, user: &str, path: &str, input: &str) -> Answer {
    send(&b.door, path, input, person(user, RW))
}

fn job(b: &Bank, path: &str, input: &str) -> Answer {
    let headers = s2s::legacy_headers("svc-bank", INTERNAL, input, system_seconds()).unwrap();
    send(&b.door, path, input, headers)
}

fn s(j: &Json, key: &str) -> String {
    match j.get(key) {
        Some(Json::String(v)) => v.clone(),
        Some(Json::Null) | None => "null".to_owned(),
        Some(other) => other.compact(),
    }
}

fn reason(o: &RoundUpOutcome) -> &str {
    match o {
        RoundUpOutcome::Skipped { reason, .. } | RoundUpOutcome::Refused { reason, .. } => reason,
        _ => "none",
    }
}

#[test]
fn auto_invest_tables_have_no_balance_shaped_columns_outside_the_allowlist_shape() {
    let Some(b) = bank() else { return };
    let cols = b.rows(
        "SELECT table_name::text, column_name::text FROM information_schema.columns WHERE table_schema = 'bank' \
         AND table_name LIKE 'auto_invest%' \
         AND column_name ~* '(balance|total|running|cached|available|held|accrued|outstanding)'",
    );
    assert!(cols.is_empty(), "{cols:?}");
}

const AUTH: &str = "auth-roundup-1";

fn spare() -> Amount {
    ai::spare_change(amt("4.30"), amt("1"))
}

fn run_row(b: &Bank, run: &str) -> (String, Option<String>) {
    let r = b.rows(&format!(
        "SELECT status::text, rejection_code FROM bank.auto_invest_runs WHERE id = '{run}'"
    ));
    (r[0][0].clone().unwrap(), r[0][1].clone())
}

fn round_up_into(b: &Bank, space: &str) -> Answer {
    call(
        b,
        USER_A,
        "autoInvest.createRoundUp",
        &format!(r#"{{"assetId":"USDT","granularity":"1","targetSpaceId":"{space}"}}"#),
    )
}

fn list(b: &Bank, extra: &str) -> Vec<Json> {
    match call(
        b,
        USER_A,
        "autoInvest.list",
        &format!(r#"{{"limit":50{extra}}}"#),
    )
    .ok()
    {
        Json::Array(a) => a,
        other => panic!("{}", other.compact()),
    }
}

#[test]
fn makes_a_round_up_into_the_persons_own_space_and_refuses_every_other_target_by_name() {
    let Some(b) = bank() else { return };
    let holiday = b.space(USER_A, "TEST holiday", "USDT");
    let main = b.primary(USER_A);
    let bos = b.space(USER_B, "TEST other", "USDT");
    let euro = b.space(USER_A, "TEST euro", "EURC");
    let none = call(
        &b,
        USER_A,
        "autoInvest.createRoundUp",
        r#"{"assetId":"USDT","granularity":"1"}"#,
    );
    assert_eq!(none.cause(), "bank.auto_invest_target_invalid");
    let both = call(
        &b,
        USER_A,
        "autoInvest.createRoundUp",
        &format!(
            r#"{{"assetId":"USDT","granularity":"1","targetSpaceId":"{holiday}","targetPoolId":"{}"}}"#,
            uuid()
        ),
    );
    assert_eq!(both.cause(), "bank.auto_invest_target_invalid");
    assert_eq!(
        round_up_into(&b, &main).cause(),
        "bank.auto_invest_target_invalid"
    );
    assert_eq!(round_up_into(&b, &bos).cause(), "bank.space_not_found");
    assert_eq!(round_up_into(&b, &euro).cause(), "bank.asset_mismatch");
    b.archive(&holiday);
    assert_eq!(round_up_into(&b, &holiday).cause(), "bank.space_archived");
    assert!(
        b.rows("SELECT id::text FROM bank.auto_invest_rules")
            .is_empty()
    );

    b.unarchive(&holiday);
    let rule = round_up_into(&b, &holiday).ok();
    assert_eq!(
        (
            s(&rule, "kind"),
            s(&rule, "targetSpaceId"),
            s(&rule, "targetPoolId"),
            s(&rule, "amount"),
            s(&rule, "status")
        ),
        (
            "card_roundup".to_owned(),
            holiday.clone(),
            "null".to_owned(),
            "1".to_owned(),
            "active".to_owned()
        )
    );
    let id = s(&rule, "id");
    assert!(
        list(&b, "")
            .iter()
            .any(|r| s(r, "id") == id && s(r, "targetSpaceId") == holiday)
    );
    let other = b.space(USER_A, "TEST bills", "USDT");
    assert_eq!(
        round_up_into(&b, &other).cause(),
        "bank.auto_invest_roundup_exists"
    );
    let into = list(&b, &format!(r#","targetSpaceId":"{holiday}""#));
    assert_eq!(
        into.iter().map(|r| s(r, "id")).collect::<Vec<_>>(),
        vec![id]
    );
    assert!(list(&b, &format!(r#","targetSpaceId":"{other}""#)).is_empty());
    let blank = call(&b, USER_A, "autoInvest.list", "{}");
    assert_eq!(blank.cause(), "bank.auto_invest_list_limit_unset");
}

#[test]
fn a_round_up_into_a_pot_is_refused_where_the_partner_offers_no_pots_before_anything_is_written() {
    let Some(b) = bank() else { return };
    let holiday = b.space(USER_A, "TEST holiday", "USDT");
    call(&b, USER_A, "testPartner.set", r#"{"notOffered":["pots"]}"#).ok();
    assert_eq!(
        round_up_into(&b, &holiday).cause(),
        "bank.not_offered_by_partner"
    );
    assert!(
        b.rows("SELECT id::text FROM bank.auto_invest_rules")
            .is_empty()
    );
}

#[test]
fn moves_the_spare_change_of_a_capture_into_the_space_once_and_a_re_drive_returns_the_first_answer()
{
    let Some(b) = bank() else { return };
    b.ledger.fund(USER_A, "USDT", "10");
    let holiday = b.space(USER_A, "TEST holiday", "USDT");
    let rule = s(&round_up_into(&b, &holiday).ok(), "id");
    let auth = uuid();
    let first = b.capture(USER_A, &auth, "4.30", false);
    let RoundUpOutcome::SettledSpace {
        amount,
        space_id,
        ledger_tx_id,
    } = first.clone()
    else {
        panic!("{first:?}")
    };
    assert_eq!((amount, space_id.as_str()), (amt("0.7"), holiday.as_str()));
    assert_eq!(b.ledger.space(&holiday), "0.7");
    assert_eq!(b.ledger.main(USER_A, "USDT"), "9.3");
    assert_eq!(b.capture(USER_A, &auth, "4.30", false), first);
    assert_eq!(b.ledger.space(&holiday), "0.7");
    let runs = b.rows(&format!(
        "SELECT status::text, ledger_tx_id, client_run_id FROM bank.auto_invest_runs WHERE rule_id = '{rule}'"
    ));
    assert_eq!(runs.len(), 1);
    assert_eq!(runs[0][0].as_deref(), Some("settled"));
    assert_eq!(runs[0][1].as_deref(), Some(ledger_tx_id.as_str()));
    assert_eq!(
        runs[0][2].clone().unwrap(),
        format!("roundup:{rule}:{auth}")
    );
    let exact = b.capture(USER_A, &uuid(), "5", false);
    assert_eq!(
        (exact.status(), reason(&exact)),
        ("skipped", "bank.auto_invest_no_spare")
    );
    assert_eq!(b.ledger.space(&holiday), "0.7");
    b.ledger.reconciles();
}

#[test]
fn refuses_by_name_and_moves_nothing_when_the_account_is_empty_or_the_space_is_archived_then_settles_on_a_retry()
 {
    let Some(b) = bank() else { return };
    let holiday = b.space(USER_A, "TEST holiday", "USDT");
    let rule = s(&round_up_into(&b, &holiday).ok(), "id");
    let auth = uuid();
    let empty = b.capture(USER_A, &auth, "2.25", false);
    assert_eq!(
        (empty.status(), reason(&empty)),
        ("refused", "ledger.insufficient_funds")
    );
    assert_eq!(b.ledger.space(&holiday), "0");
    let r = b.rows(&format!(
        "SELECT status::text, rejection_code FROM bank.auto_invest_runs WHERE rule_id = '{rule}'"
    ));
    assert_eq!(
        (r[0][0].as_deref(), r[0][1].as_deref()),
        (Some("rejected"), Some("ledger.insufficient_funds"))
    );
    b.ledger.fund(USER_A, "USDT", "5");
    let retry = b.capture(USER_A, &auth, "2.25", false);
    assert_eq!((retry.status(), retry.amount()), ("settled", amt("0.75")));
    assert_eq!(b.ledger.space(&holiday), "0.75");
    b.archive(&holiday);
    let archived = b.capture(USER_A, &uuid(), "1.5", false);
    assert_eq!(
        (archived.status(), reason(&archived)),
        ("refused", "bank.space_archived")
    );
    assert_eq!(b.ledger.space(&holiday), "0.75");
    assert_eq!(b.ledger.main(USER_A, "USDT"), "4.25");
}

#[test]
fn keeps_the_run_pending_when_the_ledgers_answer_is_lost_or_names_another_movement_and_a_re_drive_moves_it_once()
 {
    let Some(b) = bank() else { return };
    b.ledger.fund(USER_A, "USDT", "10");
    let holiday = b.space(USER_A, "TEST holiday", "USDT");
    let rule = s(&round_up_into(&b, &holiday).ok(), "id");
    let auth = uuid();
    let run = || -> Vec<String> {
        b.rows(&format!(
            "SELECT status::text FROM bank.auto_invest_runs WHERE rule_id = '{rule}'"
        ))
        .into_iter()
        .map(|r| r[0].clone().unwrap())
        .collect()
    };
    b.ledger.mode(Mode::Down);
    let lost = b.capture(USER_A, &auth, "4.30", false);
    assert_eq!(
        (lost.status(), reason(&lost)),
        ("refused", "bank.ledger_outcome_unknown")
    );
    assert_eq!(run(), ["pending"]);
    let deposit = LedgerTx {
        key: "bank.deposit:test".to_owned(),
        id: "tx-deposit".to_owned(),
        posted_at: now(),
        entries: vec![
            TxEntry {
                account_id: "acct:house:rail".to_owned(),
                asset_id: "USDT".to_owned(),
                direction: "credit".to_owned(),
                amount: amt("10"),
            },
            TxEntry {
                account_id: acct_id(&main_of(USER_A, "USDT")),
                asset_id: "USDT".to_owned(),
                direction: "debit".to_owned(),
                amount: amt("10"),
            },
        ],
    };
    b.ledger.mode(Mode::Answers(deposit));
    let other = b.capture(USER_A, &auth, "4.30", false);
    assert_eq!(
        (other.status(), reason(&other)),
        ("refused", "bank.ledger_outcome_unknown")
    );
    assert_eq!(run(), ["pending"]);
    assert_eq!(b.ledger.space(&holiday), "0");
    b.ledger.mode(Mode::Books);
    for _ in 0..2 {
        let settled = b.capture(USER_A, &auth, "4.30", false);
        assert_eq!(
            (settled.status(), settled.amount()),
            ("settled", amt("0.7"))
        );
    }
    assert_eq!(run(), ["settled"]);
    assert_eq!(b.ledger.space(&holiday), "0.7");
    assert_eq!(b.ledger.main(USER_A, "USDT"), "9.3");
    b.ledger.reconciles();
}

#[test]
fn where_the_partner_bank_holds_the_money_moves_the_spare_change_as_one_partner_move_once_and_posts_nothing()
 {
    let Some(b) = bank() else { return };
    call(&b, USER_A, "testPartner.set", r#"{"custody":"off"}"#).ok();
    call(
        &b,
        USER_A,
        "testPartner.fund",
        &format!(r#"{{"fundId":"fund-{USER_A}","assetId":"USDT","amount":"10"}}"#),
    )
    .ok();
    let holiday = b.space(USER_A, "TEST holiday", "USDT");
    let rule = s(&round_up_into(&b, &holiday).ok(), "id");
    let auth = uuid();
    let first = b.capture(USER_A, &auth, "4.30", true);
    let RoundUpOutcome::SettledPartner {
        amount,
        space_id,
        partner_move_id,
    } = first.clone()
    else {
        panic!("{first:?}")
    };
    assert_eq!((amount, space_id.as_str()), (amt("0.7"), holiday.as_str()));
    let key = format!("bank.transfer.own:roundup:{rule}:{auth}:0");
    let moved = b.partner().lock().book.by_key(&key).cloned().unwrap();
    assert_eq!(
        (moved.id.as_str(), moved.amount),
        (partner_move_id.as_str(), amt("0.7"))
    );
    assert_eq!(
        (moved.from.space_id.clone(), moved.to.space_id.clone()),
        (None, Some(holiday.clone()))
    );
    assert_eq!(b.at_partner(USER_A, Some(&holiday)), "0.7");
    assert_eq!(b.at_partner(USER_A, None), "9.3");
    assert_eq!(b.capture(USER_A, &auth, "4.30", true), first);
    assert_eq!(b.at_partner(USER_A, Some(&holiday)), "0.7");
    let runs = b.rows(&format!(
        "SELECT status::text, ledger_tx_id, partner_move_id FROM bank.auto_invest_runs WHERE rule_id = '{rule}'"
    ));
    assert_eq!(
        runs,
        vec![vec![
            Some("settled".to_owned()),
            None,
            Some(partner_move_id)
        ]]
    );
    assert_eq!(b.ledger.len(), 0);
    let small = b.capture(USER_A, &uuid(), "0.5", true);
    assert_eq!((small.status(), small.amount()), ("settled", amt("0.5")));
    assert_eq!(b.at_partner(USER_A, None), "8.8");
    let mismatch = b.capture(USER_A, &uuid(), "4.30", false);
    assert_eq!(
        (mismatch.status(), reason(&mismatch)),
        ("refused", "bank.partner_custody_mismatch")
    );
    call(&b, USER_A, "testPartner.set", r#"{"custody":"on"}"#).ok();
    let other = b.capture(USER_A, &uuid(), "4.30", true);
    assert_eq!(
        (other.status(), reason(&other)),
        ("refused", "bank.partner_custody_mismatch")
    );
    call(&b, USER_A, "testPartner.set", r#"{"custody":"off"}"#).ok();
    assert_eq!(b.at_partner(USER_A, Some(&holiday)), "1.2");
    assert_eq!(b.ledger.len(), 0);
}

type Answering = dyn Fn(&HttpRequest, usize) -> Result<HttpResponse, FetchError> + Send + Sync;

#[derive(Clone)]
struct Trade {
    seen: Arc<Mutex<Vec<HttpRequest>>>,
    answer: Arc<Answering>,
}

impl Fetch for Trade {
    fn fetch(&self, req: &HttpRequest) -> Result<HttpResponse, FetchError> {
        let n = {
            let mut seen = self.seen.lock().unwrap();
            seen.push(req.clone());
            seen.iter()
                .filter(|r| r.url.contains("standing.quote"))
                .count()
        };
        (self.answer)(req, n)
    }
}

fn reply(status: u16, body: &str) -> Result<HttpResponse, FetchError> {
    Ok(HttpResponse {
        status,
        body: body.to_owned(),
    })
}

const SPOT: &str = r#"{"symbol":"BTC/USDT","base":"BTC","quote":"USDT","spot":true,"active":true,"limits":{"amount":{"min":"0.001"}}}"#;

fn quote_wire(over: &str) -> String {
    let base = r#""quoteId":"q-1","symbol":"BTC/USDT","side":"buy","requestedQty":"0.002","filledQty":"0.002","userNotional":"100","avgPrice":"50000","fullyFilled":true"#;
    let mut fields: Vec<(String, String)> = Vec::new();
    for part in json_fields(&format!("{{{base}}}"))
        .into_iter()
        .chain(json_fields(&format!("{{{over}}}")))
    {
        fields.retain(|(k, _)| *k != part.0);
        fields.push(part);
    }
    fields.retain(|(_, v)| v != "\"<omit>\"");
    format!(
        "{{{}}}",
        fields
            .iter()
            .map(|(k, v)| format!("\"{k}\":{v}"))
            .collect::<Vec<_>>()
            .join(",")
    )
}

fn json_fields(text: &str) -> Vec<(String, String)> {
    match json::parse(text).unwrap() {
        Json::Object(f) => f.into_iter().map(|(k, v)| (k, v.compact())).collect(),
        _ => vec![],
    }
}

fn execute_wire(over: &str) -> String {
    let base = r#""quoteId":"q-1","fillId":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","inAmount":"100","outAmount":"0.002""#;
    let mut fields: Vec<(String, String)> = json_fields(&format!("{{{base}}}"));
    for part in json_fields(&format!("{{{over}}}")) {
        fields.retain(|(k, _)| *k != part.0);
        fields.push(part);
    }
    fields.retain(|(_, v)| v != "\"<omit>\"");
    format!(
        "{{{}}}",
        fields
            .iter()
            .map(|(k, v)| format!("\"{k}\":{v}"))
            .collect::<Vec<_>>()
            .join(",")
    )
}

fn data(body: &str) -> String {
    format!(r#"{{"result":{{"data":{body}}}}}"#)
}

const RATE: &str = "bank.auto_invest_rate_unset";

fn standing(req: &HttpRequest, _n: usize) -> Result<HttpResponse, FetchError> {
    if req.url.contains("/api/v1/markets") {
        reply(200, &format!("[{SPOT}]"))
    } else if req.url.contains("/trpc/standing.quote") {
        reply(200, &data(&quote_wire("")))
    } else if req.url.contains("/trpc/standing.execute") {
        reply(
            200,
            &data(&execute_wire(
                r#""fillId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa""#,
            )),
        )
    } else {
        reply(404, r#"{"error":{"message":"unexpected"}}"#)
    }
}

fn quotes(f: &Trade) -> Vec<String> {
    f.seen
        .lock()
        .unwrap()
        .iter()
        .filter(|r| r.url.contains("standing.quote"))
        .map(|r| s(&json::parse(r.body.as_deref().unwrap()).unwrap(), "qty"))
        .collect()
}

fn executes(f: &Trade) -> usize {
    f.seen
        .lock()
        .unwrap()
        .iter()
        .filter(|r| r.url.contains("standing.execute"))
        .count()
}

const SPOT_NO_LIMITS: &str =
    r#"{"symbol":"BTC/USDT","base":"BTC","quote":"USDT","spot":true,"active":true}"#;

fn with_min(min: &str) -> String {
    format!(
        r#"[{{"symbol":"BTC/USDT","base":"BTC","quote":"USDT","spot":true,"active":true,"limits":{{"amount":{{"min":{min}}}}}}}]"#
    )
}
