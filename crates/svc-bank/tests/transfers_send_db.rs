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
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use service_kit::time::{Instant, js_date};
use svc_bank::db::Store;
use svc_bank::door::{self, BankDoor, DoorConfig, Kind, ServiceAuth};
use svc_bank::errors::Refusal;
use svc_bank::partner::custody::{Freeze, FreezeReading};
use svc_bank::partner::router::Wiring as PartnerWiring;
use svc_bank::spaces::ports::{DirError, Directory, Lookup, Lookups};
use svc_bank::spaces::shared::Terms;
use svc_bank::spaces::space::{self, Rules};
use svc_bank::spaces::{Tables, Wiring as SpacesWiring};
use svc_bank::transfers::personal::{self, SendInput, Sent};
use svc_bank::transfers::ports::{
    AccountOf, Bus, ExtraControls, Extras, HandleUnavailable, LockState, MemoryIdentity, NoBus,
    PartyHandles, RecipientState, RecipientStatus, RecipientUnavailable, SecurityLock,
};
use svc_bank::transfers::safety;
use svc_bank::transfers::{self, Settings, Wiring as TransfersWiring, moves};

use support::{EmptyLedger, Money, TestDb};

const SECRET: &str = "a-bank-send-db-edge-secret-long-enough-ok";
const INTERNAL: &str = "a-bank-send-db-internal-secret-long-enough";
const ADA: &str = "11111111-1111-4111-8111-111111111111";
const BOB: &str = "22222222-2222-4222-8222-222222222222";
const CY: &str = "33333333-3333-4333-8333-333333333333";
const NO_SUCH_USER: &str = "99999999-0000-4000-8000-000000000000";
const RW: &[&str] = &["bank:read", "bank:write"];
const READ: &[&str] = &["bank:read"];
const WRITE: &[&str] = &["bank:write"];

fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

#[derive(Clone, Default)]
struct Identity(Arc<MemoryIdentity>);

impl RecipientState for Identity {
    fn account_of(&self, user_id: &str) -> Result<Option<AccountOf>, RecipientUnavailable> {
        self.0.account_of(user_id)
    }
}
impl SecurityLock for Identity {
    fn read(&self, user_id: &str) -> Result<LockState, Refusal> {
        SecurityLock::read(&*self.0, user_id)
    }
}
impl PartyHandles for Identity {
    fn handle_of(&self, user_id: &str) -> Result<Option<String>, HandleUnavailable> {
        self.0.handle_of(user_id)
    }
}
impl ExtraControls for Identity {
    fn read(&self, user_id: &str) -> Result<Extras, Refusal> {
        ExtraControls::read(&*self.0, user_id)
    }
}

#[derive(Clone, Default)]
struct Recorder(Arc<Mutex<Published>>);

type Published = (Vec<(String, Json)>, bool);

impl Bus for Recorder {
    fn publish(&self, subject: &str, _msg_id: &str, envelope: &Json) -> Result<(), String> {
        let mut st = self.0.lock().unwrap();
        if st.1 {
            return Err("bus down".to_owned());
        }
        st.0.push((subject.to_owned(), envelope.get("payload").unwrap().clone()));
        Ok(())
    }
}

impl Recorder {
    fn fail(&self, down: bool) {
        self.0.lock().unwrap().1 = down;
    }
    fn of(&self, subject: &str) -> Vec<Json> {
        self.0
            .lock()
            .unwrap()
            .0
            .iter()
            .filter(|(s, _)| s == subject)
            .map(|(_, p)| p.clone())
            .collect()
    }
    fn posted(&self) -> Vec<Json> {
        self.of("intafaced.bank.personal_transfer.posted")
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

/// The posting switch, as this suite sets it.
#[derive(Clone, Default)]
struct Posting(Arc<AtomicBool>);

impl Freeze for Posting {
    fn read(&self) -> Result<FreezeReading, String> {
        Ok(FreezeReading {
            posting_enabled: !self.0.load(Ordering::SeqCst),
            cause: None,
        })
    }
}

#[derive(Clone)]
struct Owner {
    review: Option<&'static str>,
    bus: bool,
    partner_send_fee: Option<&'static str>,
}

fn pay_owner() -> Owner {
    Owner {
        review: None,
        bus: true,
        partner_send_fee: None,
    }
}

fn review_owner() -> Owner {
    Owner {
        review: Some(r#"{"USDT":"50"}"#),
        bus: true,
        partner_send_fee: None,
    }
}

struct Bank {
    door: BankDoor,
    db: TestDb,
    posting: Posting,
    identity: Identity,
    bus: Recorder,
    owner: Owner,
}

fn partner_wiring(o: &Owner, posting: &Posting, held: &[&str]) -> PartnerWiring {
    let partner = support::partner_of(held);
    PartnerWiring {
        partner: Some(match o.partner_send_fee {
            Some(fee) => partner.with_send_fee(amt(fee)),
            None => partner,
        }),
        freeze: Box::new(posting.clone()),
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
            space_limit: Some("10".to_owned()),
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

fn transfers_wiring(identity: &Identity, bus: &Recorder, o: &Owner) -> TransfersWiring {
    let mut w = TransfersWiring::none();
    w.recipients = Box::new(identity.clone());
    w.lock = Box::new(identity.clone());
    w.extras = Box::new(identity.clone());
    w.handles = Some(Box::new(identity.clone()));
    w.bus = if o.bus {
        Box::new(bus.clone())
    } else {
        Box::new(NoBus)
    };
    w.settings = Settings {
        send_review: o.review.map(str::to_owned),
        producer: "svc-bank".to_owned(),
        ..Settings::default()
    };
    w
}

fn door_for(
    db: &TestDb,
    identity: &Identity,
    bus: &Recorder,
    o: &Owner,
    partner: PartnerWiring,
) -> BankDoor {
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
    .with_partner(partner)
    .with_spaces(spaces_wiring())
    .with_transfers(transfers_wiring(identity, bus, o))
}

fn bank_with(o: Owner) -> Option<Bank> {
    let db = TestDb::new_migrated()?;
    let identity = Identity::default();
    identity
        .0
        .set_status(NO_SUCH_USER, RecipientStatus::NotFound);
    identity.0.set_handle(ADA, "ada");
    identity.0.set_handle(BOB, "bob");
    let bus = Recorder::default();
    let posting = Posting::default();
    let partner = partner_wiring(&o, &posting, &[ADA, BOB, CY]);
    let door = door_for(&db, &identity, &bus, &o, partner);
    Some(Bank {
        door,
        db,
        posting,
        identity,
        bus,
        owner: o,
    })
}

impl Bank {
    fn money(&self) -> Money<'_> {
        Money(self.door.partner().partner.as_ref().unwrap())
    }
    fn store(&self) -> Store {
        self.db.store()
    }
    fn sql(&self, q: &str) {
        self.db.client().execute(q, &[]).unwrap();
    }
    fn count(&self, sql: &str) -> i64 {
        self.db.count(sql)
    }
    fn rows(&self, sql: &str) -> Vec<Vec<Option<String>>> {
        self.db
            .client()
            .query(sql, &[])
            .unwrap()
            .iter()
            .map(|r| {
                (0..r.len())
                    .map(|i| r.get::<_, Option<String>>(i))
                    .collect()
            })
            .collect()
    }
    fn with<T>(
        &self,
        o: &Owner,
        now: Option<Instant>,
        f: impl FnOnce(&transfers::Deps<'_>) -> T,
    ) -> T {
        let partner = self.door.partner();
        let w = transfers_wiring(&self.identity, &self.bus, o);
        let store = self.store();
        let custody = partner.custody(&store);
        f(&transfers::Deps {
            store: &store,
            ledger: &EmptyLedger,
            custody: &custody,
            partner,
            w: &w,
            now: now.unwrap_or_else(door::system_now),
        })
    }
    fn svc<T>(&self, f: impl FnOnce(&transfers::Deps<'_>) -> T) -> T {
        self.with(&self.owner.clone(), None, f)
    }
    fn ready(&self, terms: bool) -> String {
        let from = primary(self, ADA);
        primary(self, BOB);
        self.money().fund(ADA, None, "USDT", "100");
        if terms {
            self.sql(
                "INSERT INTO bank.personal_transfer_terms (asset_id, per_transfer_limit, daily_limit, fee) \
                 VALUES ('USDT', 1000, 10000, 0)",
            );
        }
        from
    }
    fn owed(&self) -> Vec<String> {
        self.rows(
            "SELECT transfer_id FROM bank.personal_transfers WHERE status = 'posted' AND announced_at IS NULL \
             ORDER BY transfer_id",
        )
        .into_iter()
        .map(|r| r[0].clone().unwrap())
        .collect()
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
        ("sid", Json::str("44444444-4444-4444-8444-444444444444")),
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
    fn refused(&self, code: &str, words: &str) {
        assert_eq!(self.trpc(), code, "{}", self.1.compact());
        assert!(
            self.message().contains(words),
            "{words} not in {}",
            self.1.compact()
        );
    }
}

fn call(b: &Bank, user: &str, scopes: &[&str], path: &str, input: &str) -> Answer {
    let kind = door::call(path).map(|c| c.kind);
    let (method, url, body) = match kind {
        Some(Kind::Query) => (
            "GET",
            format!("/trpc/{path}?input={}", encode(input)),
            String::new(),
        ),
        _ => ("POST", format!("/trpc/{path}"), input.to_owned()),
    };
    let mut headers = person(user, scopes);
    headers.push(("content-type".to_owned(), "application/json".to_owned()));
    let res = b.door.handle_from(
        &Request {
            method,
            url: &url,
            headers: &headers,
            body: &body,
        },
        "req-send-db",
        "127.0.0.1",
    );
    Answer(res.status, json::parse(&res.body).unwrap())
}

fn to_user(b: &Bank, user: &str, input: &Json) -> Answer {
    call(b, user, RW, "transfers.toUser", &input.compact())
}

fn send_of(id: &str, from: &str, to: &str, amount: &str) -> Json {
    Json::obj([
        ("transferId", Json::str(id)),
        ("fromSpaceId", Json::str(from)),
        ("toUserId", Json::str(to)),
        ("amount", Json::str(amount)),
    ])
}

fn with_field(j: &Json, k: &str, v: Json) -> Json {
    let Json::Object(mut f) = j.clone() else {
        panic!()
    };
    f.retain(|(key, _)| key != k);
    f.push((k.to_owned(), v));
    Json::Object(f)
}

fn s(j: &Json, key: &str) -> String {
    match j.get(key) {
        Some(Json::String(v)) => v.clone(),
        Some(Json::Null) | None => "null".to_owned(),
        Some(other) => other.compact(),
    }
}

/// The partner's own id of the move an answer reports.
fn move_id(answer: &Json) -> String {
    s(answer.get("partnerMove").unwrap(), "id")
}

fn primary(b: &Bank, user: &str) -> String {
    space::with(&b.store(), |c| space::ensure_primary(c, user, "USDT"))
        .unwrap()
        .id
}

fn pot(b: &Bank, user: &str, name: &str) -> String {
    s(
        &call(
            b,
            user,
            RW,
            "spaces.create",
            &format!(r#"{{"assetId":"USDT","name":"{name}"}}"#),
        )
        .ok(),
        "id",
    )
}

fn own_move(b: &Bank, user: &str, id: &str, from: &str, to: &str, amount: &str) -> Json {
    call(
        b,
        user,
        RW,
        "transfers.create",
        &format!(r#"{{"transferId":"{id}","fromSpaceId":"{from}","toSpaceId":"{to}","amount":"{amount}"}}"#),
    )
    .ok()
}

fn service_send(
    d: &transfers::Deps<'_>,
    actor: &str,
    id: &str,
    from: &str,
    to: &str,
    amount: &str,
) -> Result<Sent, Box<personal::SendFailed>> {
    personal::send(
        d,
        &SendInput {
            actor_user_id: actor,
            transfer_id: id,
            from_space_id: from,
            to_user_id: to,
            amount: amt(amount),
            note: None,
            reference: None,
            request_id: None,
        },
    )
}

fn code_of(r: &Refusal) -> String {
    match r {
        Refusal::Bank(e) => e.row.code.to_owned(),
        Refusal::Trpc(e) => e.cause.clone().unwrap_or_else(|| e.code.to_owned()),
        Refusal::Other(m) => format!("other: {m}"),
    }
}

#[test]
fn records_a_note_both_handles_and_one_ledger_posting() {
    let Some(b) = bank_with(pay_owner()) else {
        return;
    };
    let from = b.ready(true);
    let send = with_field(
        &send_of("send-note-1", &from, BOB, "20"),
        "note",
        Json::str("  rent share  "),
    );
    let sent = to_user(&b, ADA, &send).ok();
    assert_eq!(s(&sent, "note"), "rent share");
    assert_eq!(s(&sent, "amount"), "20");
    assert_eq!(s(&sent, "requestId"), "null");
    assert_eq!(
        b.count("SELECT count(*) FROM bank.personal_transfers WHERE note = 'rent share'"),
        1
    );
    assert_eq!(b.count("SELECT count(*) FROM bank.transfer_messages"), 0);

    let again = to_user(&b, ADA, &with_field(&send, "note", Json::str("rent share"))).ok();
    assert_eq!(move_id(&again), move_id(&sent));
    assert_eq!(b.money().moves("bank.transfer.p2p:").len(), 1);
    assert_eq!(b.money().available(ADA), "80");
    assert_eq!(b.money().available(BOB), "20");

    assert_eq!(s(&sent, "ledgerTxId"), "null");
    assert_eq!(b.money().moves("bank.transfer.p2p:")[0].id, move_id(&sent));

    to_user(&b, ADA, &with_field(&send, "note", Json::str("different")))
        .refused("CONFLICT", "bank.personal_transfer_conflict");
    assert_eq!(b.money().moves("bank.transfer.p2p:").len(), 1);
}

#[test]
fn a_send_larger_than_what_is_left_is_refused_and_moves_nothing() {
    let Some(b) = bank_with(pay_owner()) else {
        return;
    };
    let from = b.ready(true);
    for id in ["send-left-1", "send-left-2"] {
        to_user(&b, ADA, &send_of(id, &from, BOB, "45")).ok();
    }
    let over = to_user(&b, ADA, &send_of("send-left-3", &from, BOB, "45"));
    over.refused(
        "CONFLICT",
        "The partner reports 10 USDT in this account, less than 45. Nothing was moved.",
    );
    assert_eq!(b.money().available(ADA), "10");
    assert_eq!(b.money().available(BOB), "90");
}

#[test]
fn a_shared_pots_viewer_moves_no_money_in_or_out_a_contributor_adds_and_only_the_owner_takes_out() {
    let Some(b) = bank_with(pay_owner()) else {
        return;
    };
    let main = b.ready(true);
    let shared = pot(&b, ADA, "Shared TEST");
    own_move(&b, ADA, "shared-fill", &main, &shared, "40");
    for (user, role) in [(BOB, "contributor"), (CY, "viewer")] {
        b.money().fund(user, None, "USDT", "20");
        b.sql(&format!(
            "WITH invite AS (INSERT INTO bank.shared_pot_invites \
             (id, space_id, inviter_user_id, invitee_user_id, role, expires_at, accepted_at) \
             VALUES (gen_random_uuid(), '{shared}', '{ADA}', '{user}', '{role}', now() + interval '1 hour', now()) RETURNING id) \
             INSERT INTO bank.shared_pot_members (space_id, user_id, role, invite_id) \
             SELECT '{shared}'::uuid, '{user}'::text, '{role}'::text, id FROM invite"
        ));
    }
    let bobs = primary(&b, BOB);
    let cys = primary(&b, CY);
    let before = b.money().keys();
    let refused = |user: &str, id: &str, from: &str, to: &str, words: &str| {
        call(
            &b,
            user,
            RW,
            "transfers.create",
            &format!(
                r#"{{"transferId":"{id}","fromSpaceId":"{from}","toSpaceId":"{to}","amount":"5"}}"#
            ),
        )
        .refused("FORBIDDEN", words);
    };
    let only_owner = "Only the owner of a shared pot can take money out of it";
    refused(
        CY,
        "viewer-in",
        &cys,
        &shared,
        "A viewer of a shared pot can see it but cannot move money into it",
    );
    refused(CY, "viewer-out", &shared, &cys, only_owner);
    refused(BOB, "contributor-out", &shared, &bobs, only_owner);
    to_user(&b, BOB, &send_of("contributor-send", &shared, CY, "5"))
        .refused("FORBIDDEN", only_owner);
    assert_eq!(b.money().keys(), before);

    own_move(&b, BOB, "contributor-in", &bobs, &shared, "5");
    assert_eq!(b.money().pot(&shared), "45");
    assert_eq!(b.money().available(BOB), "15");
    assert_eq!(b.money().available(CY), "20");
}

#[test]
fn tells_both_people_a_send_posted_with_the_facts_of_the_posting_and_a_lost_publish_never_fails_the_send()
 {
    let Some(b) = bank_with(pay_owner()) else {
        return;
    };
    let from = b.ready(true);
    let sent = to_user(&b, ADA, &send_of("send-notice-1", &from, BOB, "12.50")).ok();
    let notices = b.bus.posted();
    assert_eq!(notices.len(), 1);
    let n = &notices[0];
    for (k, v) in [
        ("transferId", "send-notice-1"),
        ("senderUserId", ADA),
        ("recipientUserId", BOB),
        ("amount", "12.5"),
        ("assetId", "USDT"),
        ("ledgerTxId", "null"),
        ("partnerMoveId", move_id(&sent).as_str()),
    ] {
        assert_eq!(s(n, k), v, "{k}");
    }
    assert!(js_date(&s(n, "postedAt")).is_some());

    assert_ne!(
        to_user(&b, ADA, &send_of("send-notice-2", &from, BOB, "1000")).0,
        200
    );
    assert_eq!(b.bus.posted().len(), 1);

    b.bus.fail(true);
    let quiet = to_user(&b, ADA, &send_of("send-notice-3", &from, BOB, "1")).ok();
    assert_ne!(move_id(&quiet), "null");
    assert_eq!(b.money().available(BOB), "13.5");
    assert_eq!(b.bus.posted().len(), 1);
    assert_eq!(b.owed(), ["send-notice-3"]);
}

#[test]
fn a_retried_send_whose_notice_was_lost_announces_it_then_and_once_announced_never_again() {
    let Some(b) = bank_with(pay_owner()) else {
        return;
    };
    let from = b.ready(true);
    let send = send_of("send-notice-retry", &from, BOB, "5");
    b.bus.fail(true);
    let first = to_user(&b, ADA, &send).ok();
    assert_eq!(b.owed(), ["send-notice-retry"]);

    b.bus.fail(false);
    let again = to_user(&b, ADA, &send).ok();
    assert_eq!(move_id(&again), move_id(&first));
    let notices: Vec<(String, String)> = b
        .bus
        .posted()
        .iter()
        .map(|n| (s(n, "transferId"), s(n, "partnerMoveId")))
        .collect();
    assert_eq!(notices, [("send-notice-retry".to_owned(), move_id(&first))]);
    assert!(b.owed().is_empty());
    assert_eq!(b.money().available(BOB), "5");

    to_user(&b, ADA, &send).ok();
    assert_eq!(b.bus.posted().len(), 1);
}

#[test]
fn the_recovery_pass_announces_owed_sends_older_than_the_grace_keeps_failures_owed_and_leaves_young_ones_alone()
 {
    let Some(b) = bank_with(pay_owner()) else {
        return;
    };
    let from = b.ready(true);
    b.bus.fail(true);
    for id in ["send-owed-old", "send-owed-young"] {
        to_user(&b, ADA, &send_of(id, &from, BOB, "2")).ok();
    }
    b.sql(
        "UPDATE bank.personal_transfers SET posted_at = now() - interval '5 minutes' \
         WHERE transfer_id = 'send-owed-old'",
    );
    let posted_at = b.rows(
        "SELECT to_char(posted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') \
         FROM bank.personal_transfers WHERE transfer_id = 'send-owed-old'",
    )[0][0]
        .clone()
        .unwrap();
    let pass = |b: &Bank| {
        b.svc(|d| personal::announce_unannounced(d, 50))
            .unwrap()
            .into_iter()
            .collect::<Vec<_>>()
    };

    assert_eq!(pass(&b), [Err("bank.transfer_notice_failed".to_owned())]);
    assert_eq!(b.owed(), ["send-owed-old", "send-owed-young"]);

    b.bus.fail(false);
    assert_eq!(pass(&b), [Ok(())]);
    let notices = b.bus.posted();
    assert_eq!(
        notices
            .iter()
            .map(|n| s(n, "transferId"))
            .collect::<Vec<_>>(),
        ["send-owed-old"]
    );
    assert_eq!(s(&notices[0], "postedAt"), posted_at);
    assert_eq!(b.owed(), ["send-owed-young"]);
    assert!(pass(&b).is_empty());
    assert_eq!(b.bus.posted().len(), 1);
}

#[test]
fn a_posted_send_records_its_own_fee_and_the_network_fee_its_book_stated() {
    let Some(b) = bank_with(pay_owner()) else {
        return;
    };
    let from = b.ready(true);
    b.svc(|d| service_send(d, ADA, "send-fees-own-book", &from, BOB, "4"))
        .unwrap();
    assert_eq!(
        b.rows(
            "SELECT fee::text, network_fee::text FROM bank.personal_transfers \
              WHERE transfer_id = 'send-fees-own-book'"
        ),
        [[
            Some("0.000000000000000000".to_owned()),
            Some("0.000000000000000000".to_owned())
        ]]
    );
}

#[test]
fn with_no_notices_wired_a_send_still_posts_and_its_notice_stays_owed() {
    let Some(b) = bank_with(pay_owner()) else {
        return;
    };
    let from = b.ready(true);
    let unwired = Owner {
        bus: false,
        ..pay_owner()
    };
    b.with(&unwired, None, |d| {
        service_send(d, ADA, "send-notice-unwired", &from, BOB, "4")
    })
    .unwrap();
    assert_eq!(b.money().available(BOB), "4");
    assert_eq!(b.owed(), ["send-notice-unwired"]);
    b.sql("UPDATE bank.personal_transfers SET posted_at = now() - interval '5 minutes'");
    assert_eq!(
        b.with(&unwired, None, |d| personal::announce_unannounced(d, 50))
            .unwrap(),
        [Err("bank.transfer_notice_failed".to_owned())]
    );
}

#[test]
fn refuses_a_control_character_note_and_posts_nothing() {
    let Some(b) = bank_with(pay_owner()) else {
        return;
    };
    let from = b.ready(true);
    call(
        &b,
        ADA,
        WRITE,
        "transfers.toUser",
        &with_field(
            &send_of("send-bad-note", &from, BOB, "1"),
            "note",
            Json::str("hi\nthere"),
        )
        .compact(),
    )
    .refused("BAD_REQUEST", "bank.personal_note_invalid");
    assert!(b.money().moves("bank.transfer.p2p:").is_empty());
}

#[test]
fn refuses_a_send_when_no_limits_are_published_nothing_reserved_nothing_posted() {
    let Some(b) = bank_with(pay_owner()) else {
        return;
    };
    let from = b.ready(false);
    for _ in 0..2 {
        let a = to_user(&b, ADA, &send_of("send-blank-terms-1", &from, BOB, "10"));
        assert!(
            a.message().contains("bank.personal_transfer_terms_unset"),
            "{}",
            a.1.compact()
        );
    }
    assert_eq!(b.count("SELECT count(*) FROM bank.personal_transfers"), 0);
    assert!(b.money().moves("bank.transfer.p2p:").is_empty());
    assert_eq!(b.money().available(ADA), "100");
    assert_eq!(b.money().available(BOB), "0");
}

#[test]
fn a_quote_names_the_network_fee_the_partner_holding_the_money_reports_and_null_when_it_says_none()
{
    let Some(b) = bank_with(Owner {
        partner_send_fee: Some("0.5"),
        ..pay_owner()
    }) else {
        return;
    };
    b.sql(
        "INSERT INTO bank.personal_transfer_terms (asset_id, per_transfer_limit, daily_limit, fee) \
         VALUES ('EUR', 1000, 5000, 0)",
    );
    let quote = |b: &Bank| {
        call(
            b,
            ADA,
            RW,
            "transfers.quote",
            r#"{"assetId":"EUR","amount":"25"}"#,
        )
        .ok()
    };
    let set = |input: &str| call(&b, ADA, RW, "testPartner.set", input).ok();
    let held = quote(&b);
    assert_eq!(
        held.get("networkFee"),
        Some(&Json::str("0.5")),
        "{}",
        held.compact()
    );
    assert_eq!(held.get("withinPerTransfer"), Some(&Json::Bool(true)));
    set(r#"{"fee":"unknown"}"#);
    let unknown = quote(&b);
    assert_eq!(
        unknown.get("networkFee"),
        Some(&Json::Null),
        "{}",
        unknown.compact()
    );
    assert!(b.money().moves("bank.transfer.p2p:").is_empty());
}

#[test]
fn quotes_only_a_published_zero_fee_and_refuses_an_unpublished_or_unwired_fee() {
    let Some(b) = bank_with(pay_owner()) else {
        return;
    };
    let from = b.ready(false);
    let quote = |b: &Bank, amount: &str| {
        call(
            b,
            ADA,
            RW,
            "transfers.quote",
            &format!(r#"{{"assetId":"USDT","amount":"{amount}"}}"#),
        )
    };
    quote(&b, "10").refused("PRECONDITION_FAILED", "bank.personal_transfer_terms_unset");

    b.sql(
        "INSERT INTO bank.personal_transfer_terms (asset_id, per_transfer_limit, daily_limit, fee) \
         VALUES ('USDT', 25.5, 100, 0)",
    );
    assert_eq!(
        quote(&b, "10").ok().compact(),
        Json::obj([
            ("assetId", Json::str("USDT")),
            ("amount", Json::str("10")),
            ("perTransferLimit", Json::str("25.5")),
            ("dailyLimit", Json::str("100")),
            ("spentToday", Json::str("0")),
            ("remainingToday", Json::str("100")),
            ("fee", Json::str("0")),
            ("feeBlocker", Json::Null),
            ("networkFee", Json::str("0")),
            ("withinPerTransfer", Json::Bool(true)),
            ("withinDaily", Json::Bool(true)),
        ])
        .compact()
    );

    to_user(&b, ADA, &send_of("send-over-cap", &from, BOB, "26"))
        .refused("BAD_REQUEST", "bank.personal_transfer_limit_exceeded");
    assert!(b.money().moves("bank.transfer.p2p:").is_empty());

    to_user(&b, ADA, &send_of("send-under-cap", &from, BOB, "20")).ok();
    let q = quote(&b, "10").ok();
    assert_eq!(
        (
            s(&q, "spentToday"),
            s(&q, "remainingToday"),
            s(&q, "withinDaily")
        ),
        ("20".to_owned(), "80".to_owned(), "true".to_owned())
    );

    b.sql(&format!(
        "INSERT INTO bank.personal_transfers (transfer_id, from_user_id, from_space_id, to_user_id, asset_id, amount, status, created_at) \
         VALUES ('send-in-flight', '{ADA}', '{from}', '{BOB}', 'USDT', 5, 'reserved', now()), \
                ('send-stale', '{ADA}', '{from}', '{BOB}', 'USDT', 70, 'reserved', now() - interval '16 minutes')"
    ));
    let q = quote(&b, "10").ok();
    assert_eq!(
        (
            s(&q, "spentToday"),
            s(&q, "remainingToday"),
            s(&q, "withinDaily")
        ),
        ("25".to_owned(), "75".to_owned(), "true".to_owned())
    );
    b.sql(
        "DELETE FROM bank.personal_transfers WHERE transfer_id IN ('send-in-flight', 'send-stale')",
    );

    b.sql("UPDATE bank.personal_transfer_terms SET fee = 1.5 WHERE asset_id = 'USDT'");
    let q = quote(&b, "1").ok();
    assert_eq!(
        (s(&q, "fee"), s(&q, "feeBlocker")),
        (
            "1.5".to_owned(),
            "bank.personal_transfer_fee_unwired".to_owned()
        )
    );
    let before = b.money().keys().len();
    to_user(&b, ADA, &send_of("send-fee-blocked", &from, BOB, "1"))
        .refused("PRECONDITION_FAILED", "bank.personal_transfer_fee_unwired");
    assert_eq!(b.money().keys().len(), before);
}

#[test]
fn an_own_space_transfer_that_reuses_the_id_of_a_send_books_separately() {
    let Some(b) = bank_with(pay_owner()) else {
        return;
    };
    b.ready(true);
    b.money().fund(BOB, None, "USDT", "40");
    let main = primary(&b, BOB);
    let named = pot(&b, BOB, "Spending");
    let own = own_move(&b, BOB, "own-space-key", &main, &named, "12.5");
    let paid = to_user(&b, BOB, &send_of("own-space-key", &main, ADA, "12.5")).ok();
    assert_ne!(move_id(&paid), move_id(&own));
    let keys = b.money().keys();
    assert!(keys.contains(&"bank.transfer.own:own-space-key:0".to_owned()));
    assert!(keys.contains(&"bank.transfer.p2p:own-space-key:0".to_owned()));
    assert_eq!(b.money().total("USDT"), "140");
}

#[test]
fn j_identity_14_2_the_posting_freeze_refuses_a_send_nothing_reserved_nothing_moved_and_a_send_after_the_freeze_moves_once()
 {
    let Some(b) = bank_with(pay_owner()) else {
        return;
    };
    let main = b.ready(true);
    let id = "frozen-send";
    b.posting.0.store(true, Ordering::SeqCst);
    let refused = b
        .svc(|d| service_send(d, ADA, id, &main, BOB, "5"))
        .unwrap_err();
    assert!(refused.definite);
    assert_eq!(code_of(&refused.refusal), "bank.posting_frozen");
    assert_eq!(
        b.count(&format!(
            "SELECT count(*) FROM bank.personal_transfers WHERE transfer_id = '{id}'"
        )),
        0
    );
    assert_eq!(b.money().available(ADA), "100");
    assert_eq!(b.money().posts(), 0);

    b.posting.0.store(false, Ordering::SeqCst);
    b.money().lose_next_reply(ADA);
    let unknown = b
        .svc(|d| service_send(d, ADA, "unproved-send", &main, BOB, "5"))
        .unwrap_err();
    assert!(!unknown.definite);
    assert_eq!(
        b.rows("SELECT status FROM bank.personal_transfers WHERE transfer_id = 'unproved-send'"),
        [[Some("reserved".to_owned())]]
    );

    for _ in 0..2 {
        let sent = b
            .svc(|d| service_send(d, ADA, id, &main, BOB, "5"))
            .unwrap();
        assert!(matches!(sent, Sent::Posted(_)));
    }
    assert_eq!(
        b.money().moves(&format!("bank.transfer.p2p:{id}:0")).len(),
        1
    );
}

#[test]
fn refuses_a_session_that_lacks_the_procedure_scope() {
    let Some(b) = bank_with(pay_owner()) else {
        return;
    };
    let forbidden = |a: Answer| assert_eq!(a.trpc(), "FORBIDDEN", "{}", a.1.compact());
    forbidden(call(
        &b,
        ADA,
        READ,
        "transfers.toUser",
        &send_of(
            "send-no-scope",
            "55555555-5555-4555-8555-555555555555",
            BOB,
            "1",
        )
        .compact(),
    ));
    forbidden(call(
        &b,
        ADA,
        WRITE,
        "transfers.quote",
        r#"{"assetId":"USDT","amount":"1"}"#,
    ));
}

fn held(a: &Answer, id: &str) {
    a.refused("PRECONDITION_FAILED", &format!("Payment {id} is in review"));
}

#[test]
fn holds_a_send_above_the_line_in_review_with_its_reason_class_nothing_taken_and_a_retry_answers_the_same()
 {
    let Some(b) = bank_with(review_owner()) else {
        return;
    };
    let from = b.ready(true);
    let send = with_field(
        &send_of("held-send-1", &from, BOB, "60"),
        "note",
        Json::str("Rent, TEST"),
    );
    held(&to_user(&b, ADA, &send), "held-send-1");
    held(&to_user(&b, ADA, &send), "held-send-1");
    let view = call(
        &b,
        ADA,
        RW,
        "transfers.held",
        r#"{"transferId":"held-send-1"}"#,
    )
    .ok();
    for (k, v) in [
        ("transferId", "held-send-1"),
        ("status", "in_review"),
        ("reasonClass", "amount_over_review_line"),
        ("amount", "60"),
        ("assetId", "USDT"),
        ("note", "Rent, TEST"),
        ("toHandle", "bob"),
        ("ledgerTxId", "null"),
        ("decidedAt", "null"),
    ] {
        assert_eq!(s(&view, k), v, "{k}");
    }
    assert!(b.money().moves("bank.transfer.p2p:").is_empty());
    assert_eq!(b.money().available(ADA), "100");
    assert_eq!(b.money().available(BOB), "0");
    assert_eq!(b.count("SELECT count(*) FROM bank.personal_transfers"), 0);
    to_user(&b, ADA, &with_field(&send, "amount", Json::str("61")))
        .refused("CONFLICT", "bank.personal_transfer_conflict");
    to_user(&b, ADA, &send_of("small-send-1", &from, BOB, "50")).ok();
    assert_eq!(b.money().moves("bank.transfer.p2p:").len(), 1);
    assert_eq!(b.money().available(BOB), "50");
}

#[test]
fn a_send_whose_partner_answer_was_lost_reads_confirming_until_the_partner_answers_then_completed_under_its_one_move()
 {
    let Some(b) = bank_with(pay_owner()) else {
        return;
    };
    let set = |user: &str, input: &str| call(&b, user, RW, "testPartner.set", input).ok();
    let from = primary(&b, ADA);
    primary(&b, BOB);
    b.sql(
        "INSERT INTO bank.personal_transfer_terms (asset_id, per_transfer_limit, daily_limit, fee) \
         VALUES ('USDT', 1000, 10000, 0)",
    );
    call(
        &b,
        ADA,
        RW,
        "testPartner.fund",
        r#"{"fundId":"fund-confirming-1","assetId":"USDT","amount":"100"}"#,
    )
    .ok();
    let send = with_field(
        &send_of("confirming-send-1", &from, BOB, "2"),
        "note",
        Json::str("Coffee, TEST"),
    );
    set(ADA, r#"{"nextReply":"lost"}"#);
    to_user(&b, ADA, &send).refused("SERVICE_UNAVAILABLE", "did not answer");
    let key = "bank.transfer.p2p:confirming-send-1:0";
    let partner = b.door.partner().partner.as_ref().unwrap();
    let made = partner.lock().book.by_key(key).cloned().unwrap();
    let read = |user: &str| {
        call(
            &b,
            user,
            READ,
            "transfers.sent",
            r#"{"transferId":"confirming-send-1"}"#,
        )
    };
    set(ADA, r#"{"down":true}"#);
    let confirming = read(ADA).ok();
    for (k, v) in [
        ("transferId", "confirming-send-1"),
        ("status", "confirming"),
        ("amount", "2"),
        ("assetId", "USDT"),
        ("note", "Coffee, TEST"),
        ("toHandle", "bob"),
        ("partnerMove", "null"),
        ("ledgerTxId", "null"),
        ("postedAt", "null"),
    ] {
        assert_eq!(s(&confirming, k), v, "{k}");
    }
    assert_eq!(
        b.count("SELECT count(*) FROM bank.personal_transfers WHERE status = 'reserved'"),
        1
    );
    for who in [BOB, CY] {
        read(who).refused("NOT_FOUND", "bank.personal_transfer_not_found");
    }
    set(ADA, r#"{"down":false}"#);
    let completed = read(ADA).ok();
    assert_eq!(s(&completed, "status"), "completed");
    assert_eq!(
        completed.get("partnerMove").map(|m| s(m, "id")),
        Some(made.id.clone())
    );
    assert_ne!(s(&completed, "postedAt"), "null");
    assert_eq!(read(ADA).ok(), completed);
    let retried = to_user(&b, ADA, &send).ok();
    assert_eq!(
        retried.get("partnerMove").map(|m| s(m, "id")),
        Some(made.id.clone())
    );
    let moves = partner.lock().moves(
        ADA,
        &svc_bank::partner::MovesQuery {
            limit: 100,
            before: None,
            asset_id: None,
            pay_ins: false,
        },
    );
    assert_eq!(moves.iter().filter(|m| m.key == key).count(), 1);
    assert_eq!(
        b.count("SELECT count(*) FROM bank.personal_transfers WHERE status = 'posted'"),
        1
    );
}

#[test]
fn only_the_sender_reads_a_held_send_anyone_else_gets_the_same_not_found_as_a_missing_id() {
    let Some(b) = bank_with(review_owner()) else {
        return;
    };
    let from = b.ready(true);
    held(
        &to_user(&b, ADA, &send_of("held-send-2", &from, BOB, "70")),
        "held-send-2",
    );
    for who in [BOB, CY] {
        call(
            &b,
            who,
            READ,
            "transfers.held",
            r#"{"transferId":"held-send-2"}"#,
        )
        .refused("NOT_FOUND", "bank.held_send_not_found");
    }
    assert_eq!(
        call(
            &b,
            ADA,
            RW,
            "transfers.held",
            r#"{"transferId":"no-such-send"}"#
        )
        .trpc(),
        "NOT_FOUND"
    );
}

#[test]
fn over_the_limits_is_refused_at_once_never_held() {
    let Some(b) = bank_with(review_owner()) else {
        return;
    };
    let from = b.ready(true);
    b.sql(
        "UPDATE bank.personal_transfer_terms SET per_transfer_limit = 55 WHERE asset_id = 'USDT'",
    );
    let a = to_user(&b, ADA, &send_of("held-send-3", &from, BOB, "60"));
    assert_ne!(a.0, 200);
    assert!(
        !a.message().contains("Payment held-send-3 is in review"),
        "{}",
        a.1.compact()
    );
    assert_eq!(
        b.count("SELECT count(*) FROM bank.personal_send_reviews"),
        0
    );
}

#[test]
fn a_send_held_for_review_reads_sent_by_its_sender_until_rejected() {
    let Some(b) = bank_with(review_owner()) else {
        return;
    };
    let sent = |user: &str, id: &str| b.svc(|d| safety::sent_by(d, user, id)).unwrap();
    let from = b.ready(true);
    held(
        &to_user(&b, ADA, &send_of("held-sent-1", &from, BOB, "60")),
        "held-sent-1",
    );
    held(
        &to_user(&b, ADA, &send_of("held-sent-2", &from, BOB, "60")),
        "held-sent-2",
    );
    assert_eq!(b.count("SELECT count(*) FROM bank.personal_transfers"), 0);
    assert!(sent(ADA, "held-sent-1"));
    assert!(!sent(BOB, "held-sent-1"));
    b.sql("UPDATE bank.personal_send_reviews SET status = 'releasing', decided_by = 'operator-1' WHERE transfer_id = 'held-sent-2'");
    assert!(sent(ADA, "held-sent-2"));
    b.sql("UPDATE bank.personal_send_reviews SET status = 'in_review', decided_by = NULL WHERE transfer_id = 'held-sent-2'");
    b.svc(|d| personal::reject_held(d, "held-sent-1", "operator-1"))
        .unwrap();
    assert!(!sent(ADA, "held-sent-1"));
    assert!(sent(ADA, "held-sent-2"));
}

#[test]
fn a_release_the_bank_refuses_goes_back_to_review_and_a_rejection_then_moves_nothing_and_answers_the_sender()
 {
    let Some(b) = bank_with(review_owner()) else {
        return;
    };
    let from = b.ready(true);
    let send = send_of("held-send-5", &from, BOB, "60");
    held(&to_user(&b, ADA, &send), "held-send-5");
    let refused = b
        .svc(|d| personal::release_held(d, "held-send-5"))
        .unwrap_err();
    assert_eq!(code_of(&refused), "bank.partner_path_not_built");
    assert_eq!(
        b.rows("SELECT status, decided_by FROM bank.personal_send_reviews WHERE transfer_id = 'held-send-5'"),
        [[Some("in_review".to_owned()), None]]
    );
    assert_eq!(
        s(
            &call(
                &b,
                ADA,
                RW,
                "transfers.held",
                r#"{"transferId":"held-send-5"}"#
            )
            .ok(),
            "status"
        ),
        "in_review"
    );
    assert_eq!(b.money().available(ADA), "100");

    let rejected = b
        .svc(|d| personal::reject_held(d, "held-send-5", "operator-1"))
        .unwrap();
    assert_eq!(rejected.status, "rejected");
    assert_eq!(rejected.ledger_tx_id, None);
    assert!(rejected.decided_at.is_some());
    assert_eq!(
        b.svc(|d| personal::reject_held(d, "held-send-5", "operator-1"))
            .unwrap()
            .status,
        "rejected"
    );
    to_user(&b, ADA, &send).refused("PRECONDITION_FAILED", "bank.personal_send_rejected");
    assert!(b.money().moves("bank.transfer.p2p:").is_empty());
    assert_eq!(b.money().available(ADA), "100");
    assert_eq!(b.money().available(BOB), "0");
}

#[test]
fn no_other_door_pays_another_person_above_the_line_a_transfer_to_their_space_and_a_scheduled_send_refuse_nothing_moves()
 {
    let Some(b) = bank_with(review_owner()) else {
        return;
    };
    let from = b.ready(true);
    let bobs = primary(&b, BOB);
    let starts = service_kit::time::Instant(door::system_now().0 + 60_000).iso();
    let create = |id: &str, to: &str| {
        call(
            &b,
            ADA,
            RW,
            "transfers.create",
            &format!(
                r#"{{"transferId":"{id}","fromSpaceId":"{from}","toSpaceId":"{to}","amount":"60"}}"#
            ),
        )
    };
    let schedule = |id: &str, amount: &str| {
        call(
            &b,
            ADA,
            RW,
            "transfers.schedule",
            &format!(
                r#"{{"scheduleId":"{id}","fromSpaceId":"{from}","toSpaceId":"{bobs}","amount":"{amount}","cadence":"once","startsAt":"{starts}"}}"#
            ),
        )
    };
    let door_refusal = "bank.personal_send_review_door";
    create("door-create-1", &bobs).refused("PRECONDITION_FAILED", door_refusal);
    schedule("55555555-5555-4555-8555-555555555555", "60")
        .refused("PRECONDITION_FAILED", door_refusal);
    create("door-create-2", "66666666-6666-4666-8666-666666666666")
        .refused("PRECONDITION_FAILED", door_refusal);
    assert_eq!(b.money().available(ADA), "100");
    assert_eq!(b.money().available(BOB), "0");
    schedule("77777777-7777-4777-8777-777777777777", "50").ok();
}

#[test]
fn refuses_user_to_user_transfer_when_dest_user_is_missing_nothing_posted() {
    let Some(b) = bank_with(pay_owner()) else {
        return;
    };
    let a = primary(&b, ADA);
    b.money().fund(ADA, None, "USDT", "50");
    let before = b.money().keys();
    let refused = b
        .svc(|d| moves::transfer_to_user(d, "user-transfer-missing", &a, NO_SUCH_USER, amt("10")))
        .unwrap_err();
    assert_eq!(code_of(&refused), "bank.recipient_cannot_receive");
    assert_eq!(b.money().keys(), before);
    assert_eq!(b.money().available(ADA), "50");
    assert_eq!(
        b.count(&format!(
            "SELECT count(*) FROM bank.spaces WHERE user_id = '{NO_SUCH_USER}'"
        )),
        0
    );
}

#[test]
fn pays_a_member_who_has_never_held_the_asset_their_main_account_opens_on_the_first_credit_once() {
    let Some(b) = bank_with(pay_owner()) else {
        return;
    };
    let a = primary(&b, ADA);
    b.money().fund(ADA, None, "USDT", "50");
    assert_eq!(
        b.count(&format!(
            "SELECT count(*) FROM bank.spaces WHERE user_id = '{BOB}' AND kind = 'primary'"
        )),
        0
    );
    let send = |b: &Bank| {
        b.svc(|d| moves::transfer_to_user(d, "user-transfer-first-credit", &a, BOB, amt("20")))
            .unwrap()
    };
    let first = send(&b);
    let again = send(&b);
    assert_eq!(again.id, first.id);
    assert_eq!(b.money().available(ADA), "30");
    assert_eq!(b.money().available(BOB), "20");
    assert_eq!(
        b.count(&format!(
            "SELECT count(*) FROM bank.spaces WHERE user_id = '{BOB}' AND kind = 'primary'"
        )),
        1
    );
    assert_eq!(b.money().total("USDT"), "50");
}

#[test]
fn a_transfer_to_a_person_lands_in_their_main_account_as_one_move() {
    let Some(b) = bank_with(pay_owner()) else {
        return;
    };
    let a = primary(&b, ADA);
    primary(&b, BOB);
    b.money().fund(ADA, None, "USDT", "25");
    let moved = b
        .svc(|d| moves::transfer_to_user(d, "user-transfer-stored", &a, BOB, amt("25")))
        .unwrap();
    assert_eq!(format_amount(moved.amount), "25");
    assert!(
        b.money()
            .keys()
            .iter()
            .any(|k| k.contains("user-transfer-stored"))
    );
    assert_eq!(b.money().available(ADA), "0");
    assert_eq!(b.money().available(BOB), "25");
    assert_eq!(b.money().total("USDT"), "25");
}

#[test]
fn with_no_partner_bank_a_send_is_refused_and_nothing_is_reserved() {
    let Some(b) = bank_with(pay_owner()) else {
        return;
    };
    let from = b.ready(true);
    for who in [ADA, BOB] {
        support::switch(b.money().0, who, |s| "on".clone_into(&mut s.custody));
    }
    let refused = to_user(&b, ADA, &send_of("no-partner-send", &from, BOB, "10"));
    assert!(
        refused
            .1
            .compact()
            .contains(r#""code":"bank.no_partner_bank""#),
        "{}",
        refused.1.compact()
    );
    assert_eq!(b.money().posts(), 0);
    assert_eq!(b.count("SELECT count(*) FROM bank.personal_transfers"), 0);
}

#[test]
fn a_move_into_an_account_in_another_currency_is_refused_and_moves_nothing() {
    let Some(b) = bank_with(pay_owner()) else {
        return;
    };
    let from = b.ready(true);
    let euro = space::with(&b.store(), |c| space::ensure_primary(c, ADA, "EUR"))
        .unwrap()
        .id;
    let before = b.money().keys();
    let refused = b
        .svc(|d| {
            moves::move_between(
                d,
                &moves::MoveAsk {
                    transfer_id: "move-other-currency",
                    from_space_id: &from,
                    to_space_id: &euro,
                    amount: amt("10"),
                    note: None,
                    reference: None,
                    key_space: "bank.transfer",
                },
            )
        })
        .map(|m| format_amount(m.amount));
    assert_eq!(
        refused.map_err(|r| code_of(&r)),
        Err("bank.asset_mismatch".to_owned())
    );
    assert_eq!(b.money().keys(), before);
    assert_eq!(b.money().available(ADA), "100");
}
