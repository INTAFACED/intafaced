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

use service_kit::approvals::random_uuid;
use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use service_kit::time::Instant;
use svc_bank::automations::auto_invest::Wiring as AutoInvestWiring;
use svc_bank::automations::auto_invest::service::{self as ai, Capture, RoundUpOutcome};
use svc_bank::automations::{Deps, Wiring as AutomationsWiring};
use svc_bank::door::{self, BankDoor, DoorConfig, Kind, ServiceAuth};
use svc_bank::earn::{self};
use svc_bank::partner::custody::{Freeze, FreezeReading};
use svc_bank::partner::router::Wiring as PartnerWiring;
use svc_bank::partner::{AccountRef, MoveRequest, TestPartner};
use svc_bank::spaces::ports::{DirError, Directory, Lookup, Lookups};
use svc_bank::spaces::shared::Terms;
use svc_bank::spaces::space::{self, Rules};
use svc_bank::spaces::{Tables, Wiring as SpacesWiring};
use svc_bank::transfers::Wiring as TransfersWiring;

use support::{EmptyLedger, Money, TestDb};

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

fn now() -> Instant {
    door::system_now()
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
}

fn door_for(db: &TestDb, w: AutoInvestWiring) -> BankDoor {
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
        partner: Some(support::partner_of(&[USER_A])),
        freeze: Box::new(Open),
        cash_legs: None,
        pay_in: None,
    })
    .with_spaces(SpacesWiring {
        ledger: Box::new(EmptyLedger),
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
    })
    .with_automations(AutomationsWiring {
        auto_invest: w,
        ..AutomationsWiring::none()
    })
}

fn bank() -> Option<Bank> {
    let db = TestDb::new_migrated()?;
    let door = door_for(&db, AutoInvestWiring { enabled: true });
    Some(Bank { door, db })
}

impl Bank {
    fn money(&self) -> Money<'_> {
        Money(self.door.partner().partner.as_ref().unwrap())
    }
    fn rewire(&mut self, w: AutoInvestWiring) {
        self.door = door_for(&self.db, w);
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
    fn capture(&self, user: &str, auth: &str, captured: &str) -> RoundUpOutcome {
        self.svc(None, |d| {
            ai::apply_round_up(
                d,
                &Capture {
                    user_id: user,
                    asset_id: "USDT",
                    authorization_id: auth,
                    captured: amt(captured),
                },
            )
        })
        .unwrap()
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
    assert_eq!(none.data("code"), Some(Json::str("BAD_REQUEST")));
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
fn refuses_by_name_and_moves_nothing_when_the_account_is_empty_or_the_space_is_archived_then_settles_on_a_retry()
 {
    let Some(b) = bank() else { return };
    let holiday = b.space(USER_A, "TEST holiday", "USDT");
    let rule = s(&round_up_into(&b, &holiday).ok(), "id");
    let auth = uuid();
    let short = "bank.partner_insufficient_funds";
    let empty = b.capture(USER_A, &auth, "2.25");
    assert_eq!((empty.status(), reason(&empty)), ("refused", short));
    let r = b.rows(&format!(
        "SELECT status::text, rejection_code FROM bank.auto_invest_runs WHERE rule_id = '{rule}'"
    ));
    assert_eq!(
        (r[0][0].as_deref(), r[0][1].as_deref()),
        (Some("rejected"), Some(short))
    );
    b.money().fund(USER_A, None, "USDT", "5");
    let retry = b.capture(USER_A, &auth, "2.25");
    assert_eq!((retry.status(), retry.amount()), ("settled", amt("0.75")));
    assert_eq!(b.money().pot(&holiday), "0.75");
    b.archive(&holiday);
    let archived = b.capture(USER_A, &uuid(), "1.5");
    assert_eq!(
        (archived.status(), reason(&archived)),
        ("refused", "bank.space_archived")
    );
    assert_eq!(b.money().pot(&holiday), "0.75");
    assert_eq!(b.money().available(USER_A), "4.25");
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
    let first = b.capture(USER_A, &auth, "4.30");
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
    assert_eq!(b.capture(USER_A, &auth, "4.30"), first);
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
    let small = b.capture(USER_A, &uuid(), "0.5");
    assert_eq!((small.status(), small.amount()), ("settled", amt("0.5")));
    assert_eq!(b.at_partner(USER_A, None), "8.8");
    call(&b, USER_A, "testPartner.set", r#"{"custody":"on"}"#).ok();
    let nobody = b.capture(USER_A, &uuid(), "4.30");
    assert_eq!(
        (nobody.status(), reason(&nobody)),
        ("refused", "bank.partner_custody_mismatch")
    );
    call(&b, USER_A, "testPartner.set", r#"{"custody":"off"}"#).ok();
    assert_eq!(b.at_partner(USER_A, Some(&holiday)), "1.2");
}

#[test]
fn a_round_up_whose_answer_got_lost_settles_once_on_a_retry_and_another_move_under_its_key_is_never_taken_for_it()
 {
    let Some(b) = bank() else { return };
    b.money().fund(USER_A, None, "USDT", "10");
    let holiday = b.space(USER_A, "TEST holiday", "USDT");
    let rule = s(&round_up_into(&b, &holiday).ok(), "id");
    let auth = uuid();
    b.money().lose_next_reply(USER_A);
    assert_eq!(b.capture(USER_A, &auth, "4.30").status(), "refused");
    assert_eq!(b.capture(USER_A, &auth, "4.30").status(), "settled");
    assert_eq!(b.money().pot(&holiday), "0.7");
    assert_eq!(b.money().available(USER_A), "9.3");

    let other = uuid();
    let main = AccountRef::main(USER_A, "USDT");
    let pot = AccountRef {
        space_id: Some(holiday.clone()),
        ..main.clone()
    };
    b.partner()
        .lock()
        .move_raw(
            &MoveRequest {
                key: format!("bank.transfer.own:roundup:{rule}:{other}:0"),
                from: main,
                to: pot,
                amount: amt("0.1"),
                payees: None,
            },
            now(),
        )
        .unwrap();
    let odd = b.capture(USER_A, &other, "4.30");
    assert_eq!(
        (odd.status(), reason(&odd)),
        ("refused", "bank.ledger_outcome_unknown")
    );
    assert_eq!(b.money().pot(&holiday), "0.8");
    assert_eq!(b.money().available(USER_A), "9.2");
}

#[test]
fn where_the_partner_bank_holds_the_money_an_account_short_of_the_spare_change_is_refused_by_the_partner_and_moves_nothing()
 {
    let Some(b) = bank() else { return };
    call(&b, USER_A, "testPartner.set", r#"{"custody":"off"}"#).ok();
    call(
        &b,
        USER_A,
        "testPartner.fund",
        &format!(r#"{{"fundId":"fund-{USER_A}-small","assetId":"USDT","amount":"0.2"}}"#),
    )
    .ok();
    let holiday = b.space(USER_A, "TEST holiday", "USDT");
    let rule = s(&round_up_into(&b, &holiday).ok(), "id");
    let refused = b.capture(USER_A, &uuid(), "4.30");
    assert_eq!(
        (refused.status(), reason(&refused)),
        ("refused", "bank.partner_insufficient_funds")
    );
    let runs = b.rows(&format!(
        "SELECT status::text, rejection_code, partner_move_id FROM bank.auto_invest_runs WHERE rule_id = '{}'",
        rule
    ));
    assert_eq!(
        runs,
        vec![vec![
            Some("rejected".to_owned()),
            Some("bank.partner_insufficient_funds".to_owned()),
            None
        ]]
    );
    assert_eq!(b.at_partner(USER_A, Some(&holiday)), "0");
}

#[test]
fn refuses_a_second_live_round_up_on_the_same_asset() {
    let Some(b) = bank() else { return };
    let holiday = b.space(USER_A, "TEST holiday", "USDT");
    round_up_into(&b, &holiday).ok();
    assert_eq!(
        round_up_into(&b, &holiday).cause(),
        "bank.auto_invest_roundup_exists"
    );
}

#[test]
fn skips_when_the_capture_is_already_a_multiple_of_granularity_moves_nothing_extra() {
    let Some(b) = bank() else { return };
    let holiday = b.space(USER_A, "TEST holiday", "USDT");
    b.money().fund(USER_A, None, "USDT", "100");
    round_up_into(&b, &holiday).ok();
    let out = b.capture(USER_A, &uuid(), "5");
    assert_eq!(
        (out.status(), reason(&out)),
        ("skipped", "bank.auto_invest_no_spare")
    );
    assert_eq!(b.money().holds(USER_A, None, "USDT"), "100");
    assert_eq!(b.money().pot(&holiday), "0");
}

#[test]
fn a_cancelled_round_up_moves_nothing_and_cancels_once() {
    let Some(b) = bank() else { return };
    let holiday = b.space(USER_A, "TEST holiday", "USDT");
    b.money().fund(USER_A, None, "USDT", "100");
    let rule = s(&round_up_into(&b, &holiday).ok(), "id");
    let input = format!(r#"{{"ruleId":"{rule}"}}"#);
    assert_eq!(
        call(&b, USER_A, "autoInvest.cancel", &input).ok().compact(),
        r#"{"ok":true}"#
    );
    b.capture(USER_A, &uuid(), "4.30");
    assert_eq!(b.money().holds(USER_A, None, "USDT"), "100");
    assert_eq!(b.money().pot(&holiday), "0");
    assert_eq!(
        call(&b, USER_A, "autoInvest.cancel", &input).cause(),
        "bank.auto_invest_inactive"
    );
}

#[test]
fn auto_invest_kill_skips_the_hook_capture_still_stands_nothing_swept() {
    let Some(mut b) = bank() else { return };
    let holiday = b.space(USER_A, "TEST holiday", "USDT");
    round_up_into(&b, &holiday).ok();
    b.rewire(AutoInvestWiring { enabled: false });
    b.money().fund(USER_A, None, "USDT", "1000");
    let out = b.capture(USER_A, &uuid(), "4.30");
    assert_eq!(
        (out.status(), reason(&out)),
        ("skipped", "bank.auto_invest_disabled")
    );
    assert_eq!(b.money().holds(USER_A, None, "USDT"), "1000");
    assert_eq!(b.money().pot(&holiday), "0");
}
