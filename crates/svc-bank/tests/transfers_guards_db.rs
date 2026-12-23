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
use std::sync::Mutex;

use service_kit::json::{self, Json};
use service_kit::s2s::{self, system_seconds};
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use svc_bank::door::{self, BankDoor, DoorConfig, Kind, ServiceAuth};
use svc_bank::partner::custody::{Freeze, FreezeReading};
use svc_bank::partner::router::Wiring as PartnerWiring;
use svc_bank::transfers::Approvals;
use svc_bank::transfers::step_up::{
    Binding, Gate, Request as StepUpRequest, SqlUses, StepUpUse, UseStore,
};

use support::TestDb;

const SECRET: &str = "a-bank-transfers-guards-edge-secret-long-enough";
const INTERNAL: &str = "a-bank-transfers-guards-internal-secret-long";
const ADA: &str = "11111111-1111-4111-8111-111111111111";
const BOB: &str = "22222222-2222-4222-8222-222222222222";

struct Open;

impl Freeze for Open {
    fn read(&self) -> Result<FreezeReading, String> {
        Ok(FreezeReading {
            posting_enabled: true,
            cause: None,
        })
    }
}

fn partner() -> PartnerWiring {
    PartnerWiring {
        partner: None,
        freeze: Box::new(Open),
        cash_legs: None,
        pay_in: None,
    }
}

fn bank(db: &TestDb) -> BankDoor {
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
    .with_partner(partner())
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
}

fn send(
    b: &BankDoor,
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
    let res = b.handle_from(
        &Request {
            method,
            url: &url,
            headers: &headers,
            body: &body,
        },
        "req-transfers-guards",
        "127.0.0.1",
    );
    Answer(res.status, json::parse(&res.body).unwrap())
}

fn as_service(b: &BankDoor, service: Option<&str>, path: &str, input: &str) -> Answer {
    let headers = match service {
        Some(s) => s2s::legacy_headers(s, INTERNAL, input, system_seconds()).unwrap(),
        None => Vec::new(),
    };
    send(b, path, Some(input), headers)
}

fn db() -> Option<TestDb> {
    let db = TestDb::new_migrated()?;
    Some(db)
}

const EXPIRES: &str = "2026-10-14T12:05:00.000Z";

fn use_(approval: &str, session: &str, hash: &str, op: &str) -> StepUpUse {
    StepUpUse {
        approval_id: approval.to_owned(),
        user_id: "u1".to_owned(),
        session_id: session.to_owned(),
        action_type: "bank.step_up.transfers.toUser".to_owned(),
        payload_hash: hash.to_owned(),
        operation_key: op.to_owned(),
        expires_at: service_kit::time::js_date(EXPIRES).unwrap(),
    }
}

#[test]
fn stores_once_and_hands_a_racing_writer_the_first_row() {
    let Some(db) = db() else { return };
    let store = db.store();
    let uses = SqlUses(&store);
    let first = uses
        .record(&use_("ap-1", "s1", "sha256:aaa", "transfer-0001"))
        .unwrap();
    assert_eq!(first.operation_key, "transfer-0001");
    let second = uses
        .record(&use_("ap-1", "s1", "sha256:bbb", "transfer-0002"))
        .unwrap();
    assert_eq!(second.operation_key, "transfer-0001");
    let got = uses.get("ap-1").unwrap().unwrap();
    assert_eq!(got.user_id, "u1");
    assert_eq!(got.session_id, "s1");
    assert_eq!(got.expires_at.iso(), EXPIRES);
    assert!(uses.get("missing").unwrap().is_none());
}

#[test]
fn rejects_blank_ids_at_the_database() {
    let Some(db) = db() else { return };
    let store = db.store();
    let uses = SqlUses(&store);
    assert!(uses.record(&use_(" ", "s1", "sha256:aaa", "t-1")).is_err());
    assert!(uses.record(&use_("ap-x", "s1", "sha256:aaa", "")).is_err());
    assert!(uses.record(&use_("ap-y", "", "sha256:aaa", "t-1")).is_err());
}

struct Consumes(Mutex<usize>);

impl Approvals for Consumes {
    fn consume(
        &self,
        input: &service_kit::approvals::ConsumeInput<'_>,
        _principal: Option<service_kit::approvals::PrincipalBinding<'_>>,
    ) -> Result<
        (
            service_kit::approvals::Consumed,
            service_kit::approvals::Facts,
        ),
        service_kit::approvals::ConsumeError,
    > {
        *self.0.lock().unwrap() += 1;
        Ok((
            service_kit::approvals::Consumed {
                action_type: input.target_id.to_owned(),
                target_service: input.target_service.to_owned(),
                target_id: input.target_id.to_owned(),
                status: "CONSUMED".to_owned(),
                requester_id: "u9".to_owned(),
                approver_id: Some("u9".to_owned()),
                approver_is_founder: None,
                requester_is_founder: None,
            },
            service_kit::approvals::Facts {
                kind: Some("same_person".to_owned()),
                expires_at: EXPIRES.to_owned(),
            },
        ))
    }
}

#[test]
fn the_gate_replays_the_same_operation_from_postgres_and_refuses_another() {
    let Some(db) = db() else { return };
    let store = db.store();
    let uses = SqlUses(&store);
    let identity = Consumes(Mutex::new(0));
    let gate = Gate {
        required: true,
        approvals: &identity,
        store: &uses,
        now: service_kit::time::js_date("2026-10-14T12:00:00.000Z").unwrap(),
    };
    let binding = |t: &str| Binding {
        action_type: "bank.step_up.transfers.toUser",
        fields: vec![
            ("transferId".to_owned(), t.to_owned()),
            ("amount".to_owned(), "5".to_owned()),
        ],
        operation_key: t.to_owned(),
    };
    let one = binding("t-1");
    let two = binding("t-2");
    let req = |b: &'static str, session: &'static str, binding, replay| StepUpRequest {
        user_id: b,
        session_id: session,
        binding,
        approval_id: Some("ap-gate"),
        replay,
    };
    gate.require(&req("u9", "s9", &one, true)).unwrap();
    gate.require(&req("u9", "s9", &one, true)).unwrap();
    assert_eq!(*identity.0.lock().unwrap(), 1);
    let code = |r: Result<(), svc_bank::errors::Refusal>| match r {
        Err(svc_bank::errors::Refusal::Bank(e)) => e.row.code,
        other => panic!("{other:?}"),
    };
    assert_eq!(
        code(gate.require(&req("u9", "s9", &two, true))),
        "bank.step_up_mismatch"
    );
    assert_eq!(
        code(gate.require(&req("u9", "s9", &one, false))),
        "bank.step_up_used"
    );
    assert_eq!(
        code(gate.require(&req("u9", "s-other", &one, true))),
        "bank.step_up_required"
    );
}

const SENT: &str = "tr-ann-00000001";

#[test]
fn answers_svc_support_with_one_boolean_sent_for_the_sender_not_sent_for_anyone_or_anything_else() {
    let Some(db) = db() else { return };
    let b = bank(&db);
    db.client()
        .execute(
            "INSERT INTO bank.personal_transfers \
               (transfer_id, from_user_id, from_space_id, to_user_id, asset_id, amount, status, ledger_tx_id, posted_at) \
             VALUES ($1, $2, gen_random_uuid(), $3, 'USDT', 1, 'posted', 'tx-1', now())",
            &[&SENT, &ADA, &BOB],
        )
        .unwrap();
    let ask = |user: &str, transfer: &str| {
        as_service(
            &b,
            Some("svc-support"),
            "safety.transferSent",
            &format!(r#"{{"userId":"{user}","transferId":"{transfer}"}}"#),
        )
        .ok()
        .compact()
    };
    assert_eq!(ask(ADA, SENT), r#"{"sent":true}"#);
    assert_eq!(ask(BOB, SENT), r#"{"sent":false}"#);
    assert_eq!(ask(ADA, "tr-nobody-0001"), r#"{"sent":false}"#);
}

#[test]
fn serves_svc_support_only_another_service_is_forbidden_no_service_is_unauthorized() {
    let Some(db) = db() else { return };
    let b = bank(&db);
    let input = format!(r#"{{"userId":"{ADA}","transferId":"{SENT}"}}"#);
    assert_eq!(
        as_service(&b, Some("svc-pay"), "safety.transferSent", &input).trpc(),
        "FORBIDDEN"
    );
    assert_eq!(
        as_service(&b, None, "safety.transferSent", &input).trpc(),
        "UNAUTHORIZED"
    );
    let extra = format!(r#"{{"userId":"{ADA}","transferId":"{SENT}","amount":"5"}}"#);
    assert_eq!(
        as_service(&b, Some("svc-support"), "safety.transferSent", &extra).trpc(),
        "BAD_REQUEST"
    );
}
