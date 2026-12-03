//! The `controls` slice against a real Postgres (`ledger/reconciliation-controls.pg.test.ts`, case for case), each test in
//! its own throwaway database (`support`). Without a URL it skips; with `REQUIRE_POSTGRES=1` it fails.
//!
//! Two of the TypeScript file's cases live in `tests/ops_reads_pg.rs`, the slice that owns their reads: "feeds settled
//! evaluations oldest first to svc-ops" and "answers which asked transaction ids are booked". The tRPC router's case
//! ("lists controls for compliance and refuses a treasury define without a second factor") is asked of the operator door,
//! the Rust port's one way in.
//!
//! The TypeScript cases share one database, so a later case sees what earlier ones left. Each Rust case starts empty and
//! plants what its TypeScript case relied on, saying so where it does. Outside sources are a real HTTP server on a local
//! port read through the real client, as the TypeScript's Fastify server and `fetch` are.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    reason = "a test: a failure is the point"
)]

use crate::support;

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use postgres::{Client, NoTls};
use service_kit::approvals::{ConsumeInput, Consumed};
use service_kit::json::{self, Json};
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::schema::{Outcome, Value};
use service_kit::time::Instant;
use sha2::{Digest, Sha256};
use support::TestDb;
use support::operator::{Shared, Stub, bearer, call, code as door_code, door_config, stub};
use svc_ledger::approval::{Approvals, Refused};
use svc_ledger::clock::{read_database_now, system_ms};
use svc_ledger::controls::sources::{
    Http, OUTSIDE_SNAPSHOT_TIMEOUT_MS, OpenItemsSource, SnapshotRead, Sources, Unset,
};
use svc_ledger::controls::{
    self, ASOF_INVALID, Actor, BUILTIN_IMMUTABLE, CONTROL_NOT_FOUND, ControlError, ITEMS_MOVED,
    ITEMS_NOW_ONLY, MARGIN_UNSET, NOT_REPORTED, POLICY_UNSET, RAIL_SOURCE_UNSET,
    SOURCE_UNAVAILABLE, STATE_ILLEGAL,
};
use svc_ledger::db::Store;
use svc_ledger::door::{self, DoorConfig, LedgerDoor};
use svc_ledger::freeze::MemoryBus;
use svc_ledger::migrate::FILES;
use svc_ledger::posting::engine::{Conflict, EngineOptions};
use svc_ledger::posting::{self, Posting};

const ACTOR: &str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const REASON: &str = "set the reconciliation control";
const APPROVER: &str = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const REPLAY: &str = "11111111-1111-4111-8111-111111111111";
const NETTING: &str = "33333333-3333-4333-8333-333333333333";

// ── the kit ──────────────────────────────────────────────────────────────────────────────────────────────────────

/// Why a call refused: its schema (`ZodError`, by its issues) or the control code.
#[derive(Debug)]
enum Fail {
    Zod(String),
    Control(ControlError),
}

/// `rejects.toMatchObject({ code })` / `toThrow(message)`: the code a refusal carries, else its message.
fn code(f: &Fail) -> String {
    match f {
        Fail::Control(ControlError::Code(c)) => c.clone(),
        Fail::Control(ControlError::Approval(Refused::Coded { code, .. })) => code.clone(),
        Fail::Control(e) => controls::message_of(e),
        Fail::Zod(m) => m.clone(),
    }
}

fn j(s: &str) -> Json {
    json::parse(s).unwrap_or_else(|e| panic!("{s}: {e:?}"))
}

/// A body with `$R` the reason and each named placeholder filled.
fn body(template: &str, fill: &[(&str, &str)]) -> Json {
    let mut s = template.replace("$R", REASON);
    for (k, v) in fill {
        s = s.replace(k, v);
    }
    j(&s)
}

fn parsed(name: &str, input: &Json) -> Result<Json, Fail> {
    match door::parse(name, Value::from_json(input)).unwrap() {
        Outcome::Ok(v) => Ok(v.to_json().unwrap()),
        Outcome::Issues(i) => Err(Fail::Zod(format!("{i:?}"))),
    }
}

fn actor() -> Actor {
    Actor {
        actor_id: ACTOR.to_owned(),
        request_id: Some("req-recon-1".to_owned()),
    }
}

struct Kit {
    db: TestDb,
    store: Store,
    approvals: Arc<Stub>,
    op: AtomicU32,
}

impl Kit {
    fn new() -> Option<Kit> {
        let db = TestDb::new()?;
        db.migrate(&FILES, false).unwrap();
        let store = db.store();
        Some(Kit {
            db,
            store,
            approvals: stub(Some(APPROVER), Some(true)),
            op: AtomicU32::new(0),
        })
    }

    /// A connection as the ledger's pool opens one: the `ledger` schema first.
    fn sql(&self) -> Client {
        let mut c = self.db.client();
        c.batch_execute("SET search_path = ledger, public").unwrap();
        c
    }

    fn next_op(&self) -> String {
        format!("op-recon-{}", self.op.fetch_add(1, Ordering::SeqCst) + 1)
    }

    /// `insertAccount(ownerId, createdAt = '2025-12-01T00:00:00Z')`.
    fn insert_account(&self, owner_id: &str) -> String {
        self.sql()
            .query_one(
                "INSERT INTO accounts (owner_type, owner_id, asset_id, kind, purpose, balance, created_at)
                 VALUES ('user', $1, 'USDT', 'available', '', 0, '2025-12-01T00:00:00Z') RETURNING id::text",
                &[&owner_id],
            )
            .unwrap()
            .get(0)
    }

    fn define(&self, input: &Json) -> Result<Json, Fail> {
        let input = parsed("controlDefine", input)?;
        controls::define(&self.store, &actor(), &input).map_err(Fail::Control)
    }

    fn update_with(&self, input: &Json, approvals: &dyn Approvals) -> Result<Json, Fail> {
        let input = parsed("controlUpdate", input)?;
        controls::update(&self.store, &actor(), &input, approvals).map_err(Fail::Control)
    }

    fn update(&self, input: &Json) -> Result<Json, Fail> {
        self.update_with(input, &*self.approvals)
    }

    fn run_with(
        &self,
        approvals: &dyn Approvals,
        input: &Json,
        sources: &dyn Sources,
    ) -> Result<Json, Fail> {
        let input = parsed("controlRunInput", input)?;
        controls::run(&self.store, approvals, &actor(), &input, sources, None)
            .map_err(Fail::Control)
    }

    fn run(&self, input: &Json) -> Result<Json, Fail> {
        self.run_with(&*self.approvals, input, &Unset)
    }

    fn run_from(&self, input: &Json, sources: &dyn Sources) -> Result<Json, Fail> {
        self.run_with(&*self.approvals, input, sources)
    }

    fn run_due(&self, sources: &dyn Sources) {
        controls::run_due(&self.store, sources).unwrap();
    }

    fn list(&self) -> Json {
        controls::list(&self.store).unwrap()
    }

    fn list_runs(&self, input: &Json) -> Result<Json, Fail> {
        let input = parsed("controlRuns", input)?;
        controls::list_runs(&self.store, &input).map_err(Fail::Control)
    }

    fn run_count(&self, control_id: &str) -> i64 {
        self.sql()
            .query_one(
                "SELECT count(*)::int8 FROM reconciliation_control_runs WHERE control_id = $1::text::uuid",
                &[&control_id],
            )
            .unwrap()
            .get(0)
    }

    fn state(&self, control_id: &str) -> String {
        self.sql()
            .query_one(
                "SELECT state FROM reconciliation_controls WHERE id = $1::text::uuid",
                &[&control_id],
            )
            .unwrap()
            .get(0)
    }

    /// `engine.post(recipes.deposit({ userId, assetId, amount, rail, railRef }))`.
    fn fund(&self, user_id: &str, asset_id: &str, amount: &str, rail: &str, rail_ref: &str) {
        self.fund_on(user_id, asset_id, amount, rail, rail_ref, system_ms);
    }

    /// `fund`, posted on the given posting clock.
    fn fund_on(
        &self,
        user_id: &str,
        asset_id: &str,
        amount: &str,
        rail: &str,
        rail_ref: &str,
        clock_ms: fn() -> i64,
    ) {
        let request = j(&format!(
            r#"{{"idempotencyKey":"deposit:{rail}:{rail_ref}","module":"ledger","reason":"deposit.credited","meta":{{"rail":"{rail}","railRef":"{rail_ref}"}},"entries":[{{"account":{{"ownerType":"treasury","ownerId":"rail:{rail}","assetId":"{asset_id}","kind":"available"}},"direction":"credit","amount":"{amount}"}},{{"account":{{"ownerType":"user","ownerId":"{user_id}","assetId":"{asset_id}","kind":"available"}},"direction":"debit","amount":"{amount}"}}]}}"#
        ));
        let p = Posting::new(
            Arc::new(MemoryBus::default()),
            "svc-ledger".to_owned(),
            true,
            EngineOptions {
                conflict: Conflict::Refuse,
                clock_skew_bound_ms: None,
                clock_ms,
            },
            false,
            None,
        );
        posting::post(&self.store, &p, None, "dual", &request, None).unwrap();
    }

    /// One of INTAFACED's own records, as `builderFeeEarn` and `partnerFeeEarn` book them: house fees debited, what the
    /// venue or partner owes us credited.
    fn post_own(
        &self,
        key: &str,
        module: &str,
        reason: &str,
        fees: &str,
        owed: &str,
        amount: &str,
    ) {
        self.post_own_asset(key, module, reason, fees, owed, ("USDT", amount));
    }

    fn post_own_asset(
        &self,
        key: &str,
        module: &str,
        reason: &str,
        fees: &str,
        owed: &str,
        (asset, amount): (&str, &str),
    ) {
        let request = j(&format!(
            r#"{{"idempotencyKey":"{key}","module":"{module}","reason":"{reason}","meta":{{}},"entries":[{{"account":{{"ownerType":"house","ownerId":"{fees}","assetId":"{asset}","kind":"available"}},"direction":"debit","amount":"{amount}"}},{{"account":{{"ownerType":"treasury","ownerId":"{owed}","assetId":"{asset}","kind":"available"}},"direction":"credit","amount":"{amount}"}}]}}"#
        ));
        let p = Posting::new(
            Arc::new(MemoryBus::default()),
            "svc-ledger".to_owned(),
            true,
            EngineOptions {
                conflict: Conflict::Refuse,
                clock_skew_bound_ms: None,
                clock_ms: system_ms,
            },
            false,
            None,
        );
        posting::post(&self.store, &p, None, "dual", &request, None).unwrap();
    }

    /// A user's available account of one asset.
    fn user_account(&self, user_id: &str, asset_id: &str) -> String {
        self.sql()
            .query_one(
                "SELECT id::text FROM accounts WHERE owner_type = 'user' AND owner_id = $1 AND asset_id = $2 AND kind = 'available'",
                &[&user_id, &asset_id],
            )
            .unwrap()
            .get(0)
    }

    /// The one-sided USDT fixture rows the margin case writes (two debits, no credit, the cached balance left at 0): the
    /// whole-book cases of the TypeScript file run with them in the book, so their USDT row is broken and each is judged
    /// on another asset's row alone.
    fn one_sided_usdt(&self, owner_id: &str, tx: (&str, &str)) -> String {
        let account = self.insert_account(owner_id);
        let mut c = self.sql();
        c.batch_execute(
            "ALTER TABLE ledger_entries DISABLE TRIGGER ledger_entries_tx_must_balance",
        )
        .unwrap();
        c.execute(
            "INSERT INTO ledger_tx (id, idempotency_key, module, reason, meta, posted_at, hash, previous_hash)
             VALUES ($1::text::uuid, 'recon-t1-' || $1, 'bank', 'bank.transfer.in', '{}'::jsonb, '2026-01-01T00:00:00Z', 'h1', NULL),
                    ($2::text::uuid, 'recon-t2-' || $2, 'bank', 'bank.transfer.in', '{}'::jsonb, '2026-01-02T00:00:00Z', 'h2', 'h1')",
            &[&tx.0, &tx.1],
        )
        .unwrap();
        c.execute(
            "INSERT INTO ledger_entries (tx_id, account_id, asset_id, direction, amount, balance_after)
             VALUES ($1::text::uuid, $3::text::uuid, 'USDT', 'debit', 10, 10),
                    ($2::text::uuid, $3::text::uuid, 'USDT', 'debit', 15, 25)",
            &[&tx.0, &tx.1, &account],
        )
        .unwrap();
        c.batch_execute("ALTER TABLE ledger_entries ENABLE TRIGGER ledger_entries_tx_must_balance")
            .unwrap();
        account
    }
}

// ── reading answers ──────────────────────────────────────────────────────────────────────────────────────────────

fn at<'a>(v: &'a Json, path: &str) -> &'a Json {
    path.split('.').fold(v, |cur, k| {
        cur.get(k)
            .unwrap_or_else(|| panic!("{path}: no {k} in {}", v.compact()))
    })
}

fn st(v: &Json, path: &str) -> String {
    match at(v, path) {
        Json::String(s) => s.clone(),
        other => panic!("{path}: {}", other.compact()),
    }
}

fn arr<'a>(v: &'a Json, path: &str) -> &'a [Json] {
    match at(v, path) {
        Json::Array(a) => a,
        other => panic!("{path}: {}", other.compact()),
    }
}

fn strings(v: &Json, path: &str) -> Vec<String> {
    arr(v, path)
        .iter()
        .map(|x| match x {
            Json::String(s) => s.clone(),
            other => panic!("{}", other.compact()),
        })
        .collect()
}

/// Object keys in one order, so two values compare as `toEqual` does.
fn canon(v: &Json) -> Json {
    match v {
        Json::Object(o) => {
            let mut kv: Vec<(String, Json)> =
                o.iter().map(|(k, x)| (k.clone(), canon(x))).collect();
            kv.sort_by(|a, b| a.0.cmp(&b.0));
            Json::Object(kv)
        }
        Json::Array(a) => Json::Array(a.iter().map(canon).collect()),
        other => other.clone(),
    }
}

/// `toEqual`.
fn assert_equal(actual: &Json, expected: &str) {
    assert_eq!(
        canon(actual).compact(),
        canon(&j(expected)).compact(),
        "toEqual"
    );
}

/// `toMatchObject`: every key the expected names, recursively; arrays element for element.
fn subset(expected: &Json, actual: &Json) -> bool {
    match (expected, actual) {
        (Json::Object(e), Json::Object(_)) => e
            .iter()
            .all(|(k, x)| actual.get(k).is_some_and(|a| subset(x, a))),
        (Json::Array(e), Json::Array(a)) => {
            e.len() == a.len() && e.iter().zip(a).all(|(x, y)| subset(x, y))
        }
        _ => expected == actual,
    }
}

fn assert_match(actual: &Json, expected: &str) {
    assert!(
        subset(&j(expected), actual),
        "toMatchObject: {} in {}",
        expected,
        actual.compact()
    );
}

fn asset<'a>(run: &'a Json, id: &str) -> &'a Json {
    arr(run, "assets")
        .iter()
        .find(|a| st(a, "assetId") == id)
        .unwrap_or_else(|| panic!("no {id} in {}", run.compact()))
}

fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

fn pause(ms: u64) {
    std::thread::sleep(Duration::from_millis(ms));
}

// ── a local HTTP server, as the TypeScript's Fastify one ─────────────────────────────────────────────────────────

struct Req {
    method: String,
    path: String,
    query: Vec<(String, String)>,
    headers: Vec<(String, String)>,
    body: String,
}

impl Req {
    fn query(&self, k: &str) -> Option<String> {
        self.query
            .iter()
            .find(|(q, _)| q == k)
            .map(|(_, v)| v.clone())
    }
    fn header(&self, k: &str) -> Option<String> {
        self.headers
            .iter()
            .find(|(h, _)| h.eq_ignore_ascii_case(k))
            .map(|(_, v)| v.clone())
    }
}

/// One request's query pairs.
type Query = Vec<(String, String)>;

/// What a route answers: its status, extra headers and JSON body.
type Reply = (u16, Vec<(String, String)>, String);
type Handler = Arc<dyn Fn(&Req) -> Reply + Send + Sync>;

fn ok(body: String) -> Reply {
    (200, Vec::new(), body)
}

/// Listen on a free local port; each connection answers one request. The base URL.
fn serve(handler: impl Fn(&Req) -> Reply + Send + Sync + 'static) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let handler: Handler = Arc::new(handler);
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(stream) = stream else { continue };
            let h = handler.clone();
            std::thread::spawn(move || answer(stream, &h));
        }
    });
    base
}

fn answer(mut stream: TcpStream, handler: &Handler) {
    let mut reader = BufReader::new(stream.try_clone().unwrap());
    let mut line = String::new();
    if reader.read_line(&mut line).unwrap_or(0) == 0 {
        return;
    }
    let mut parts = line.split_whitespace();
    let method = parts.next().unwrap_or_default().to_owned();
    let target = parts.next().unwrap_or_default().to_owned();
    let mut headers = Vec::new();
    loop {
        let mut h = String::new();
        reader.read_line(&mut h).unwrap();
        let h = h.trim_end();
        if h.is_empty() {
            break;
        }
        if let Some((k, v)) = h.split_once(':') {
            headers.push((k.trim().to_owned(), v.trim().to_owned()));
        }
    }
    let length = headers
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case("content-length"))
        .map_or(0, |(_, v)| v.parse::<usize>().unwrap());
    let mut raw = vec![0; length];
    reader.read_exact(&mut raw).unwrap();
    let url = url::Url::parse(&format!("http://local{target}")).unwrap();
    let req = Req {
        method,
        path: url.path().to_owned(),
        query: url
            .query_pairs()
            .map(|(k, v)| (k.into_owned(), v.into_owned()))
            .collect(),
        headers,
        body: String::from_utf8(raw).unwrap(),
    };
    let (status, extra, out) = handler(&req);
    let mut head = format!(
        "HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n",
        out.len()
    );
    for (k, v) in extra {
        head.push_str(&format!("{k}: {v}\r\n"));
    }
    head.push_str("\r\n");
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(out.as_bytes());
}

fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
    list.iter()
        .map(|(a, b)| ((*a).to_owned(), (*b).to_owned()))
        .collect()
}

/// `reconciliationSourcesFrom(outsideSnapshotUrl, railStatementUrls, fetch, undefined, openItems)` on the real client.
/// The real client reading each reporter's report from its own address, and nothing else.
fn reporting(reports: &[(&str, &str)]) -> Http {
    Http {
        report_urls: pairs(reports),
        ..http(None, &[], None)
    }
}

fn http(book: Option<&str>, rails: &[(&str, &str)], items: Option<&[(&str, &str)]>) -> Http {
    Http {
        outside_snapshot_url: book.map(str::to_owned),
        rail_statement_urls: pairs(rails),
        fetch: Arc::new(service_kit::http::UreqFetch::new()),
        timeout_ms: OUTSIDE_SNAPSHOT_TIMEOUT_MS,
        open_items: items.map(|urls| OpenItemsSource {
            urls: pairs(urls),
            sign: Arc::new(|payload: &str, _url: &str| {
                Ok(vec![("x-test-signed".to_owned(), payload.to_owned())])
            }),
        }),
        report_urls: Vec::new(),
    }
}

/// One open item as svc-pay lists it.
#[derive(Clone)]
struct Listed {
    held: bool,
    id: String,
    asset_id: String,
    /// Signed: an uncovered reversal is negative.
    amount: String,
    seen: Option<String>,
}

fn held(id: &str, asset_id: &str, amount: &str) -> Listed {
    Listed {
        held: true,
        id: id.to_owned(),
        asset_id: asset_id.to_owned(),
        amount: amount.to_owned(),
        seen: None,
    }
}

fn unfunded(id: &str, asset_id: &str, amount: &str) -> Listed {
    Listed {
        held: false,
        ..held(id, asset_id, amount)
    }
}

/// svc-pay's open-items page for this offset and limit: the items, their total and per-asset sums.
fn items_page(listed: &[Listed], user_id: &str, tx_prefix: &str, ask: &Json) -> String {
    let n = |k: &str| match ask.get(k) {
        Some(Json::Number(v)) => {
            #[expect(
                clippy::cast_possible_truncation,
                clippy::cast_sign_loss,
                reason = "a page number"
            )]
            let whole = *v as usize;
            whole
        }
        _ => panic!("no {k}"),
    };
    let (offset, limit) = (n("offset"), n("limit"));
    let all: Vec<String> = listed
        .iter()
        .enumerate()
        .map(|(i, item)| {
            let (kind, status, reason) = if item.held {
                ("held", "held_travel_rule", "null")
            } else {
                ("reversal_unfunded", "needs_review", "\"reversal_unfunded\"")
            };
            format!(
                r#"{{"depositId":"{}","kind":"{kind}","userId":"{user_id}","assetId":"{}","networkId":"ethereum","txHash":"{tx_prefix}{i}","outputIndex":0,"amount":"{}","signedAmount":"{}","status":"{status}","reason":{reason},"detectedAt":"{}"}}"#,
                item.id,
                item.asset_id,
                item.amount.replace('-', ""),
                item.amount,
                item.seen.as_deref().unwrap_or("2026-01-01T00:00:00.000Z"),
            )
        })
        .collect();
    let mut assets: Vec<&str> = Vec::new();
    for i in listed {
        if !assets.contains(&i.asset_id.as_str()) {
            assets.push(&i.asset_id);
        }
    }
    let sums: Vec<String> = assets
        .iter()
        .map(|a| {
            let of = |h: bool| listed.iter().filter(move |i| i.asset_id == *a && i.held == h);
            let add = |h: bool| of(h).map(|i| amt(&i.amount.replace('-', ""))).sum::<Amount>();
            format!(
                r#"{{"networkId":"ethereum","assetId":"{a}","held":"{}","heldCount":{},"reversalUnfunded":"{}","reversalUnfundedCount":{},"net":"{}"}}"#,
                format_amount(add(true)),
                of(true).count(),
                format_amount(add(false)),
                of(false).count(),
                format_amount(add(true) - add(false)),
            )
        })
        .collect();
    let to = (offset + limit).min(all.len());
    let from = offset.min(to);
    format!(
        r#"{{"items":[{}],"total":{},"sums":[{}]}}"#,
        all[from..to].join(","),
        all.len(),
        sums.join(",")
    )
}

// ── approvals ────────────────────────────────────────────────────────────────────────────────────────────────────

/// What one consume was asked, every field.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Asked {
    approval_id: String,
    operation_id: String,
    payload_hash: String,
    target_service: String,
    target_id: String,
    expected_version: String,
    replay: Option<(String, Option<String>)>,
}

fn asked_of(input: &ConsumeInput<'_>) -> Asked {
    Asked {
        approval_id: input.approval_id.to_owned(),
        operation_id: input.operation_id.to_owned(),
        payload_hash: input.payload_hash.to_owned(),
        target_service: input.target_service.to_owned(),
        target_id: input.target_id.to_owned(),
        expected_version: input.expected_version.to_owned(),
        replay: input.replay.map(|r| {
            (
                r.request_id.to_owned(),
                r.consumer_principal_id.map(str::to_owned),
            )
        }),
    }
}

/// Identity replaying a consume this operation already made, attested by both founders or not.
struct ReplayingIdentity {
    attested: bool,
    seen: Mutex<Option<String>>,
}

impl Approvals for ReplayingIdentity {
    fn consume(&self, input: &ConsumeInput<'_>) -> Result<Consumed, Refused> {
        *self.seen.lock().unwrap() = input.replay.map(|r| r.request_id.to_owned());
        Ok(Consumed {
            action_type: "ledger.reconciliation_control.run".to_owned(),
            target_service: input.target_service.to_owned(),
            target_id: input.target_id.to_owned(),
            status: "CONSUMED".to_owned(),
            requester_id: "founder-a".to_owned(),
            approver_id: Some("founder-b".to_owned()),
            approver_is_founder: self.attested.then_some(true),
            requester_is_founder: self.attested.then_some(true),
        })
    }
}

/// Identity that refuses by throwing.
struct Refusing;

impl Approvals for Refusing {
    fn consume(&self, _: &ConsumeInput<'_>) -> Result<Consumed, Refused> {
        Err(Refused::Thrown("identity refused".to_owned()))
    }
}

/// The stub, recording what each consume was asked.
struct Recording {
    inner: Arc<Stub>,
    seen: Mutex<Vec<Asked>>,
}

impl Approvals for Recording {
    fn consume(&self, input: &ConsumeInput<'_>) -> Result<Consumed, Refused> {
        self.seen.lock().unwrap().push(asked_of(input));
        self.inner.consume(input)
    }
}

/// The stub, after a pause of the control commits (while identity answers).
struct Pausing {
    url: String,
    control_id: String,
    inner: Arc<Stub>,
}

impl Approvals for Pausing {
    fn consume(&self, input: &ConsumeInput<'_>) -> Result<Consumed, Refused> {
        let mut c = Client::connect(&self.url, NoTls).unwrap();
        c.execute(
            "UPDATE ledger.reconciliation_controls SET state = 'paused', version = version + 1 WHERE id = $1::text::uuid",
            &[&self.control_id],
        )
        .unwrap();
        self.inner.consume(input)
    }
}

// ── the cases ────────────────────────────────────────────────────────────────────────────────────────────────────

#[test]
fn refuses_activation_with_a_blank_tolerance_and_leaves_the_control_draft() {
    let Some(k) = Kit::new() else { return };
    let before = arr(&k.list(), "controls").len();
    // Define with activate stores nothing when the policy is incomplete: no orphan draft on a retry.
    let refused = k
        .define(&body(
            r#"{"template":"threshold","accountSet":{"mode":"query","assetId":"USDT"},"reason":"$R","activate":true}"#,
            &[],
        ))
        .unwrap_err();
    assert_eq!(code(&refused), POLICY_UNSET);
    assert_eq!(arr(&k.list(), "controls").len(), before);
    let defined = k
        .define(&body(
            r#"{"template":"threshold","accountSet":{"mode":"query","assetId":"USDT"},"reason":"$R"}"#,
            &[],
        ))
        .unwrap();
    let id = st(&defined, "id");
    let refused = k
        .update(&body(
            r#"{"controlId":"$ID","reason":"$R","activate":true}"#,
            &[("$ID", &id)],
        ))
        .unwrap_err();
    assert_eq!(code(&refused), POLICY_UNSET);
    let listed = k.list();
    let draft = arr(&listed, "controls")
        .iter()
        .find(|c| st(c, "id") == id)
        .unwrap();
    assert_eq!(st(draft, "state"), "draft");
    assert_equal(at(draft, "tolerance"), r#"{"status":"unset"}"#);
    let audit: Vec<(String, String, String)> = k
        .sql()
        .query(
            "SELECT actor_id, reason, action FROM reconciliation_control_audit WHERE control_id = $1::text::uuid",
            &[&id],
        )
        .unwrap()
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get(2)))
        .collect();
    assert_eq!(
        audit,
        [(ACTOR.to_owned(), REASON.to_owned(), "define".to_owned())]
    );
}

#[test]
fn keeps_the_three_built_in_controls_when_a_delete_is_attempted() {
    let Some(k) = Kit::new() else { return };
    let deleted = k
        .sql()
        .execute(
            "DELETE FROM reconciliation_controls WHERE builtin_key = 'replay'",
            &[],
        )
        .unwrap_err();
    assert!(
        format!("{deleted:?}").contains("cannot be removed"),
        "{deleted:?}"
    );
    let listed = k.list();
    let keys: Vec<Json> = arr(&listed, "controls")
        .iter()
        .filter(|c| at(c, "builtin") == &Json::Bool(true))
        .map(|c| at(c, "checkKind").clone())
        .collect();
    assert_equal(
        &Json::Array(keys),
        r#"[{"status":"set","value":"chain"},{"status":"set","value":"netting"},{"status":"set","value":"replay"}]"#,
    );
    let refused = k
        .update(&body(
            r#"{"controlId":"$ID","reason":"$R","explanation":"remove the built-in"}"#,
            &[("$ID", REPLAY)],
        ))
        .unwrap_err();
    assert_eq!(code(&refused), BUILTIN_IMMUTABLE);
}

#[test]
fn includes_a_new_matching_account_on_the_next_run() {
    let Some(k) = Kit::new() else { return };
    let defined = k
        .define(&body(
            r#"{"template":"threshold","accountSet":{"mode":"query","ownerIdPrefix":"abcdeaaa-1111-4111-8111-"},
                "schedule":{"cadence":"weekly","isoWeekday":1,"hour":0,"minute":0},"severity":"warning",
                "tolerance":{"default":"0"},"threshold":{"bound":"min","byAsset":{"USDT":"0"}},"reason":"$R"}"#,
            &[],
        ))
        .unwrap();
    let id = st(&defined, "id");
    let active = k
        .update(&body(
            r#"{"controlId":"$ID","reason":"$R","activate":true}"#,
            &[("$ID", &id)],
        ))
        .unwrap();
    assert_eq!(st(&active, "state"), "active");
    assert_match(
        at(&active, "schedule"),
        r#"{"status":"set","period":"iso_week"}"#,
    );
    let first = k.insert_account("abcdeaaa-1111-4111-8111-000000000001");
    let run1 = k
        .run(&body(
            r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-1","operationId":"$OP"}"#,
            &[("$ID", &id), ("$OP", &k.next_op())],
        ))
        .unwrap();
    assert_eq!(strings(&run1, "accounts"), std::slice::from_ref(&first));
    assert_eq!(st(&run1, "status"), "PASS");
    let second = k.insert_account("abcdeaaa-1111-4111-8111-000000000002");
    let run2 = k
        .run(&body(
            r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-2","operationId":"$OP"}"#,
            &[("$ID", &id), ("$OP", &k.next_op())],
        ))
        .unwrap();
    let mut both = vec![first, second];
    both.sort();
    assert_eq!(strings(&run2, "accounts"), both);
}

/// A source whose whole-book read first looks at the run row the control has stored.
struct LooksFirst {
    url: String,
    control_id: String,
    seen: Mutex<bool>,
}

impl Sources for LooksFirst {
    fn outside_balance(&self, _: i64) -> SnapshotRead {
        let mut c = Client::connect(&self.url, NoTls).unwrap();
        let rows = c
            .query(
                "SELECT status, sources->'ledger'->>'asOf' FROM ledger.reconciliation_control_runs WHERE control_id = $1::text::uuid",
                &[&self.control_id],
            )
            .unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].get::<_, String>(0), "started");
        let as_of: String = rows[0].get(1);
        assert!(
            as_of.len() > 5
                && as_of[..4].chars().all(|c| c.is_ascii_digit())
                && &as_of[4..5] == "-",
            "{as_of}"
        );
        *self.seen.lock().unwrap() = true;
        SnapshotRead::Unset
    }
    fn rail_statement(&self, _: i64, _: &str) -> SnapshotRead {
        SnapshotRead::Unset
    }
    fn parity(&self, _: i64) -> SnapshotRead {
        SnapshotRead::Unset
    }
}

#[test]
fn stores_the_result_row_before_reading_and_shows_an_absent_outside_balance_as_unset() {
    let Some(k) = Kit::new() else { return };
    // Earlier TypeScript cases leave USDT accounts in the book; one stands for them, so the set is not empty.
    k.insert_account("abcdeaaa-0000-4000-8000-000000000001");
    let defined = k
        .define(&body(
            r#"{"template":"outside_balance","accountSet":{"mode":"query","assetId":"USDT"},
                "schedule":{"cadence":"daily","hour":0,"minute":0},"severity":"info","tolerance":{"default":"0"},
                "reason":"$R","activate":true}"#,
            &[],
        ))
        .unwrap();
    let id = st(&defined, "id");
    let sources = LooksFirst {
        url: k.db.url.clone(),
        control_id: id.clone(),
        seen: Mutex::new(false),
    };
    let run = k
        .run_from(
            &body(
                r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-3","operationId":"$OP"}"#,
                &[("$ID", &id), ("$OP", &k.next_op())],
            ),
            &sources,
        )
        .unwrap();
    assert!(*sources.seen.lock().unwrap());
    assert_eq!(st(&run, "outsideSide"), "unset");
    assert_eq!(st(&run, "status"), "UNSET");
    assert!(
        arr(&run, "assets")
            .iter()
            .all(|a| st(a, "expected") == "unset" && st(a, "difference") == "unset")
    );
}

#[test]
fn a_past_read_finds_the_set_with_one_hashed_lookup_of_posted_entries_never_a_walk_of_every_account_8044()
 {
    let Some(k) = Kit::new() else { return };
    // Issue #8044: on a young database with no statistics, a per-account EXISTS was planned as a correlated subplan that,
    // for a readAt before every posting, read every entry of every account in the set. The posted side must be one
    // uncorrelated lookup that Postgres hashes once. Temporary tables of the same shape shadow the real ones on this
    // connection (pg_temp is searched first) and are never analysed, so the planner sees exactly that young database.
    let mut c = k.sql();
    let mut tx = c.transaction().unwrap();
    for table in ["accounts", "ledger_tx", "ledger_entries"] {
        tx.batch_execute(&format!(
            "CREATE TEMP TABLE {table} (LIKE {table} INCLUDING DEFAULTS INCLUDING INDEXES) ON COMMIT DROP"
        ))
        .unwrap();
    }
    tx.batch_execute(
        "INSERT INTO accounts (owner_type, owner_id, asset_id, kind)
         SELECT 'user', gen_random_uuid()::text, 'USDT', 'available' FROM generate_series(1, 3000);
         INSERT INTO ledger_tx (idempotency_key, module, reason, hash)
         SELECT 'recon-8044-' || g, 'bank', 'bank.transfer.in', 'h' FROM generate_series(1, 30000) g;
         INSERT INTO ledger_entries (tx_id, account_id, asset_id, direction, amount, balance_after)
         SELECT t.id, a.id, 'USDT', 'debit', 1, 1
           FROM (SELECT id, row_number() OVER () AS n FROM ledger_tx) t
           JOIN (SELECT id, row_number() OVER () AS n FROM accounts) a ON a.n = 1 + (t.n % 3000);",
    )
    .unwrap();
    let read_at = "2025-06-01T00:00:00.000Z";
    let plan: Vec<String> = tx
        .query(
            &format!(
                "EXPLAIN SELECT id, asset_id FROM accounts WHERE {} AND asset_id = 'USDT'",
                controls::existed_at(1)
            ),
            &[&read_at],
        )
        .unwrap()
        .iter()
        .map(|r| r.get(0))
        .collect();
    tx.rollback().unwrap();
    let text = plan.join("\n");
    // The filter names the subplan it evaluates: `(hashed SubPlan 1)` is built once, a bare `(SubPlan 1)` runs per row.
    let subplans: Vec<usize> = text.match_indices("SubPlan ").map(|(i, _)| i).collect();
    let closed = |i: usize| {
        let rest = &text[i + "SubPlan ".len()..];
        let digits = rest.chars().take_while(char::is_ascii_digit).count();
        digits > 0 && rest[digits..].starts_with(')')
    };
    assert!(
        subplans
            .iter()
            .any(|&i| closed(i) && text[..i].ends_with("(hashed ")),
        "{text}"
    );
    assert!(
        !subplans
            .iter()
            .any(|&i| closed(i) && !text[..i].ends_with("hashed ")),
        "{text}"
    );
}

#[test]
fn reads_a_past_instant_minus_the_margin_accepts_0_and_refuses_a_blank_margin_or_a_future_instant()
{
    let Some(k) = Kit::new() else { return };
    let account = k.one_sided_usdt(
        "abcdeaaa-1111-4111-8111-000000000010",
        (
            "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01",
            "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02",
        ),
    );
    let defined = k
        .define(&body(
            r#"{"template":"threshold","accountSet":{"mode":"explicit","accountIds":["$A"]},
                "schedule":{"cadence":"hourly","minute":0},"severity":"critical","tolerance":{"default":"0"},
                "threshold":{"bound":"max","byAsset":{"USDT":"1000"}},"reason":"$R","activate":true}"#,
            &[("$A", &account)],
        ))
        .unwrap();
    let id = st(&defined, "id");
    let input = |extra: &str, approval: &str| {
        body(
            &format!(
                r#"{{"controlId":"$ID","reason":"$R","asOf":"2026-01-02T00:00:10.000Z"{extra},"approvalId":"{approval}","operationId":"$OP"}}"#
            ),
            &[("$ID", &id), ("$OP", &k.next_op())],
        )
    };
    let refused = k.run(&input("", "appr-4")).unwrap_err();
    assert!(
        matches!(refused, Fail::Control(ControlError::Code(_))),
        "{refused:?}"
    );
    assert_eq!(
        code(&k.run(&input("", "appr-4")).unwrap_err()),
        MARGIN_UNSET
    );
    let exact = k.run(&input(r#","margin":"0""#, "appr-5")).unwrap();
    assert_eq!(st(asset(&exact, "USDT"), "observed"), "25");
    let margined = k.run(&input(r#","margin":"20""#, "appr-6")).unwrap();
    assert_eq!(st(&margined, "readAt"), "2026-01-01T23:59:50.000Z");
    assert_eq!(st(asset(&margined, "USDT"), "observed"), "10");
    let future = k
        .run(&body(
            r#"{"controlId":"$ID","reason":"$R","asOf":"2999-01-01T00:00:00.000Z","margin":"0","approvalId":"appr-7","operationId":"$OP"}"#,
            &[("$ID", &id), ("$OP", &k.next_op())],
        ))
        .unwrap_err();
    assert_eq!(code(&future), ASOF_INVALID);
}

fn door(k: &Kit, sources: Arc<dyn Sources>) -> LedgerDoor {
    LedgerDoor::new(DoorConfig {
        reconciliation_sources: sources,
        ..door_config(
            &k.db,
            Arc::new(MemoryBus::default()),
            Box::new(Shared(k.approvals.clone())),
        )
    })
    .unwrap()
}

#[test]
fn lists_controls_for_compliance_and_refuses_a_treasury_define_without_a_second_factor() {
    let Some(k) = Kit::new() else { return };
    let d = door(&k, Arc::new(Unset));
    let (status, listed) = call(
        &d,
        "GET",
        "/operator/reconciliation/controls",
        Some(bearer(&["admin:compliance"], false)),
        "",
    );
    assert_eq!(status, 200);
    assert_eq!(
        arr(&listed, "controls")
            .iter()
            .filter(|c| at(c, "builtin") == &Json::Bool(true))
            .count(),
        3
    );
    let payload = body(
        r#"{"template":"source_parity","accountSet":{"mode":"query","assetId":"USDT"},"reason":"$R"}"#,
        &[],
    )
    .compact();
    let (status, refused) = call(
        &d,
        "POST",
        "/operator/reconciliation/controls",
        Some(bearer(&["admin:treasury"], false)),
        &payload,
    );
    // tRPC's UNAUTHORIZED: the door's 401 with the second factor's code.
    assert_eq!((status, door_code(&refused)), (401, Some("mfa.required")));
    assert_eq!(arr(&k.list(), "controls").len(), 3);
}

/// `replayControl()`.
fn replay_control(k: &Kit) -> String {
    let defined = k
        .define(&body(
            r#"{"template":"threshold","accountSet":{"mode":"query","assetId":"USDT"},
                "schedule":{"cadence":"daily","hour":0,"minute":0},"severity":"info","tolerance":{"default":"0"},
                "threshold":{"bound":"min","byAsset":{"USDT":"0"}},"margin":"0","reason":"$R","activate":true}"#,
            &[],
        ))
        .unwrap();
    st(&defined, "id")
}

fn stored_statuses(k: &Kit, operation_id: &str) -> Vec<String> {
    k.sql()
        .query(
            "SELECT status FROM reconciliation_control_runs WHERE operation_id = $1",
            &[&operation_id],
        )
        .unwrap()
        .iter()
        .map(|r| r.get(0))
        .collect()
}

#[test]
fn inserts_the_run_when_identity_replays_an_attested_consume_of_this_operation_id() {
    let Some(k) = Kit::new() else { return };
    let id = replay_control(&k);
    let op = k.next_op();
    let identity = ReplayingIdentity {
        attested: true,
        seen: Mutex::new(None),
    };
    let run = k
        .run_with(
            &identity,
            &body(
                r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-replay","operationId":"$OP"}"#,
                &[("$ID", &id), ("$OP", &op)],
            ),
            &Unset,
        )
        .unwrap();
    assert_eq!(identity.seen.lock().unwrap().as_deref(), Some(op.as_str()));
    assert_ne!(st(&run, "status"), "started");
    assert_eq!(stored_statuses(&k, &op), [st(&run, "status")]);
}

#[test]
fn refuses_a_replayed_consume_without_the_founder_attestation_and_stores_no_run() {
    let Some(k) = Kit::new() else { return };
    let id = replay_control(&k);
    let op = k.next_op();
    let identity = ReplayingIdentity {
        attested: false,
        seen: Mutex::new(None),
    };
    let refused = k
        .run_with(
            &identity,
            &body(
                r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-replay-unattested","operationId":"$OP"}"#,
                &[("$ID", &id), ("$OP", &op)],
            ),
            &Unset,
        )
        .unwrap_err();
    assert_eq!(code(&refused), "action_approval.not_founders");
    assert!(stored_statuses(&k, &op).is_empty());
}

/// A run's row put back to `started`, and the control's set made unreadable, so the resume throws in its accounts phase.
fn restart_unreadable(k: &Kit, run_id: &str, control_id: &str) {
    let mut c = k.sql();
    c.execute(
        "UPDATE reconciliation_control_runs SET status = 'started', phase = '', error_code = '', finished_at = NULL
          WHERE id = $1::text::uuid",
        &[&run_id],
    )
    .unwrap();
    c.execute(
        "UPDATE reconciliation_controls SET account_set = '{\"mode\":\"nope\"}'::jsonb WHERE id = $1::text::uuid",
        &[&control_id],
    )
    .unwrap();
}

#[test]
fn finishes_a_started_run_as_error_when_evaluate_throws_and_a_later_retry_stays_on_that_row() {
    let Some(k) = Kit::new() else { return };
    let defined = k
        .define(&body(
            r#"{"template":"threshold","accountSet":{"mode":"query","assetId":"USDT"},
                "schedule":{"cadence":"hourly","minute":0},"severity":"warning","tolerance":{"default":"0"},
                "threshold":{"bound":"min","byAsset":{"USDT":"0"}},"margin":"0","reason":"$R","activate":true}"#,
            &[],
        ))
        .unwrap();
    let id = st(&defined, "id");
    let op = k.next_op();
    let run = |approval: &str| {
        k.run(&body(
            r#"{"controlId":"$ID","reason":"$R","approvalId":"$AP","operationId":"$OP"}"#,
            &[("$ID", &id), ("$OP", &op), ("$AP", approval)],
        ))
        .unwrap()
    };
    let first = run("appr-started");
    assert_ne!(st(&first, "status"), "started");
    restart_unreadable(&k, &st(&first, "id"), &id);
    let resumed = run("appr-started-again");
    assert_eq!(st(&resumed, "id"), st(&first, "id"));
    assert_eq!(st(&resumed, "status"), "ERROR");
    assert_equal(
        at(&resumed, "phase"),
        r#"{"status":"set","value":"accounts"}"#,
    );
    assert_equal(
        at(&resumed, "errorCode"),
        &format!(r#"{{"status":"set","value":"{SOURCE_UNAVAILABLE}"}}"#),
    );
    let again = run("appr-started-third");
    assert_match(
        &again,
        &format!(r#"{{"id":"{}","status":"ERROR"}}"#, st(&first, "id")),
    );
}

#[test]
fn resumes_a_started_schedule_row_and_skips_a_terminal_one() {
    let Some(k) = Kit::new() else { return };
    let defined = k
        .define(&body(
            r#"{"template":"threshold","accountSet":{"mode":"query","assetId":"USDT"},
                "schedule":{"cadence":"hourly","minute":0},"severity":"info","tolerance":{"default":"0"},
                "threshold":{"bound":"max","byAsset":{"USDT":"1000"}},"margin":"0","reason":"$R","activate":true}"#,
            &[],
        ))
        .unwrap();
    let id = st(&defined, "id");
    k.run_due(&Unset);
    // The current hour and the hour before it (caught up, so a due instant no tick landed after still runs).
    let opened: Vec<(String, String, String, i64)> = k
        .sql()
        .query(
            "SELECT id::text, status, finished_at::text, floor(extract(epoch FROM period_start) * 1000)::int8
               FROM reconciliation_control_runs WHERE control_id = $1::text::uuid ORDER BY period_start DESC",
            &[&id],
        )
        .unwrap()
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get(2), r.get(3)))
        .collect();
    assert_eq!(opened.len(), 2);
    assert_eq!(opened[0].3 - opened[1].3, 3_600_000);
    assert!(opened.iter().all(|r| r.1 != "started"));
    k.run_due(&Unset);
    let skipped: (String, String) = {
        let r = k
            .sql()
            .query_one(
                "SELECT status, finished_at::text FROM reconciliation_control_runs WHERE id = $1::text::uuid",
                &[&opened[0].0],
            )
            .unwrap();
        (r.get(0), r.get(1))
    };
    assert_eq!(skipped, (opened[0].1.clone(), opened[0].2.clone()));
    restart_unreadable(&k, &opened[0].0, &id);
    k.run_due(&Unset);
    let resumed: (String, String, String) = {
        let r = k
            .sql()
            .query_one(
                "SELECT status, phase, error_code FROM reconciliation_control_runs WHERE id = $1::text::uuid",
                &[&opened[0].0],
            )
            .unwrap();
        (r.get(0), r.get(1), r.get(2))
    };
    assert_eq!(
        resumed,
        (
            "ERROR".to_owned(),
            "accounts".to_owned(),
            SOURCE_UNAVAILABLE.to_owned()
        )
    );
}

#[test]
fn pauses_resumes_and_retires_a_control_paused_and_retired_run_nothing_retired_is_final() {
    let Some(k) = Kit::new() else { return };
    let defined = k
        .define(&body(
            r#"{"template":"threshold","accountSet":{"mode":"query","ownerIdPrefix":"abcdeaaa-3333-4333-8333-"},
                "schedule":{"cadence":"hourly","minute":0},"severity":"warning","tolerance":{"default":"0"},
                "threshold":{"bound":"min","byAsset":{"USDT":"0"}},"reason":"$R"}"#,
            &[],
        ))
        .unwrap();
    let id = st(&defined, "id");
    let run = || {
        k.run(&body(
            r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-life","operationId":"$OP"}"#,
            &[("$ID", &id), ("$OP", &k.next_op())],
        ))
    };
    let move_to = |lifecycle: &str| {
        k.update(&body(
            r#"{"controlId":"$ID","reason":"$R","lifecycle":"$L","approvalId":"appr-move","operationId":"$OP"}"#,
            &[("$ID", &id), ("$L", lifecycle), ("$OP", &k.next_op())],
        ))
    };
    let edit = |fields: &str| {
        k.update(&body(
            &format!(r#"{{"controlId":"$ID","reason":"$R",{fields}}}"#),
            &[("$ID", &id)],
        ))
    };

    // A draft cannot be paused or resumed; a lifecycle move travels alone.
    assert_eq!(code(&move_to("pause").unwrap_err()), STATE_ILLEGAL);
    assert_eq!(code(&move_to("resume").unwrap_err()), STATE_ILLEGAL);
    let alone = k
        .update(&body(
            r#"{"controlId":"$ID","reason":"$R","lifecycle":"pause","activate":true,"approvalId":"appr-move","operationId":"$OP"}"#,
            &[("$ID", &id), ("$OP", &k.next_op())],
        ))
        .unwrap_err();
    assert!(code(&alone).contains(STATE_ILLEGAL), "{alone:?}");
    edit(r#""activate":true"#).unwrap();

    let paused = move_to("pause").unwrap();
    assert_eq!(st(&paused, "state"), "paused");
    assert_eq!(code(&run().unwrap_err()), STATE_ILLEGAL);
    k.run_due(&Unset);
    assert_eq!(k.run_count(&id), 0);
    // A paused control takes edits and stays paused; it is not activated by an update.
    let edited = edit(r#""severity":"critical""#).unwrap();
    assert_match(
        &edited,
        r#"{"state":"paused","severity":{"status":"set","value":"critical"}}"#,
    );
    assert_eq!(
        code(&edit(r#""activate":true"#).unwrap_err()),
        STATE_ILLEGAL
    );
    assert_eq!(code(&move_to("pause").unwrap_err()), STATE_ILLEGAL);

    let resumed = move_to("resume").unwrap();
    assert_eq!(st(&resumed, "state"), "active");
    // The hours that fell due while it was paused are not caught up on resume.
    k.run_due(&Unset);
    assert_eq!(k.run_count(&id), 0);
    // A resumed control runs. Its set holds no USDT account, so the ledger side is missing: FAIL by name, never a PASS
    // over a zero (OWNER 288).
    let resumed_run = run().unwrap();
    assert_eq!(st(&resumed_run, "status"), "FAIL");
    assert_match(
        at(&resumed_run, "assets"),
        r#"[{"assetId":"USDT","observed":"unset","missing":"ledger"}]"#,
    );
    assert_eq!(k.run_count(&id), 1);

    let retired = move_to("retire").unwrap();
    assert_eq!(st(&retired, "state"), "retired");
    assert_eq!(code(&run().unwrap_err()), STATE_ILLEGAL);
    for lifecycle in ["pause", "resume", "retire"] {
        assert_eq!(code(&move_to(lifecycle).unwrap_err()), STATE_ILLEGAL);
    }
    assert_eq!(
        code(&edit(r#""explanation":"revive""#).unwrap_err()),
        STATE_ILLEGAL
    );
    k.run_due(&Unset);
    // Retired keeps its row, its one run and its history.
    assert_eq!(k.run_count(&id), 1);
    assert_eq!(k.state(&id), "retired");
    let audit: Vec<(String, String, String)> = k
        .sql()
        .query(
            "SELECT detail->>'lifecycle', detail->>'from', detail->>'state' FROM reconciliation_control_audit
              WHERE control_id = $1::text::uuid AND detail ? 'lifecycle' ORDER BY id",
            &[&id],
        )
        .unwrap()
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get(2)))
        .collect();
    let own = |a: &str, b: &str, c: &str| (a.to_owned(), b.to_owned(), c.to_owned());
    assert_eq!(
        audit,
        [
            own("pause", "active", "paused"),
            own("resume", "paused", "active"),
            own("retire", "active", "retired"),
        ]
    );
}

#[test]
fn refuses_a_lifecycle_move_on_a_built_in_control_and_retires_a_draft() {
    let Some(k) = Kit::new() else { return };
    let builtin: String = k
        .sql()
        .query_one(
            "SELECT id::text FROM reconciliation_controls WHERE builtin LIMIT 1",
            &[],
        )
        .unwrap()
        .get(0);
    let move_to = |id: &str, lifecycle: &str| {
        k.update(&body(
            r#"{"controlId":"$ID","reason":"$R","lifecycle":"$L","approvalId":"appr-move","operationId":"$OP"}"#,
            &[("$ID", id), ("$L", lifecycle), ("$OP", &k.next_op())],
        ))
    };
    assert_eq!(
        code(&move_to(&builtin, "pause").unwrap_err()),
        BUILTIN_IMMUTABLE
    );
    let draft = k
        .define(&body(
            r#"{"template":"threshold","accountSet":{"mode":"query","assetId":"USDT"},"reason":"$R"}"#,
            &[],
        ))
        .unwrap();
    let retired = move_to(&st(&draft, "id"), "retire").unwrap();
    assert_eq!(st(&retired, "state"), "retired");
}

#[test]
fn binds_a_lifecycle_move_to_two_founders_the_control_the_move_and_the_reason_at_the_version_read()
{
    let Some(k) = Kit::new() else { return };
    let defined = k
        .define(&body(
            r#"{"template":"threshold","accountSet":{"mode":"query","ownerIdPrefix":"abcdeaaa-4444-4444-8444-"},
                "schedule":{"cadence":"hourly","minute":0},"severity":"warning","tolerance":{"default":"0"},
                "threshold":{"bound":"min","byAsset":{"USDT":"0"}},"reason":"$R"}"#,
            &[],
        ))
        .unwrap();
    let id = st(&defined, "id");
    let active = k
        .update(&body(
            r#"{"controlId":"$ID","reason":"$R","activate":true}"#,
            &[("$ID", &id)],
        ))
        .unwrap();
    // Without the approval ids the move is refused before it reads anything.
    assert!(
        parsed(
            "controlUpdate",
            &body(
                r#"{"controlId":"$ID","reason":"$R","lifecycle":"pause"}"#,
                &[("$ID", &id)]
            )
        )
        .is_err()
    );
    assert!(
        parsed(
            "controlUpdate",
            &body(
                r#"{"controlId":"$ID","reason":"$R","severity":"info","approvalId":"a","operationId":"o"}"#,
                &[("$ID", &id)]
            )
        )
        .is_err()
    );
    let pause = |approval: &str, op: &str, approvals: &dyn Approvals| {
        k.update_with(
            &body(
                r#"{"controlId":"$ID","reason":"$R","lifecycle":"pause","approvalId":"$AP","operationId":"$OP"}"#,
                &[("$ID", &id), ("$AP", approval), ("$OP", op)],
            ),
            approvals,
        )
    };
    // An identity that refuses leaves the control as it was.
    let refused = pause("appr-no", &k.next_op(), &Refusing).unwrap_err();
    assert_eq!(code(&refused), "identity refused");
    assert_eq!(k.state(&id), "active");
    let recording = Recording {
        inner: k.approvals.clone(),
        seen: Mutex::new(Vec::new()),
    };
    let paused = pause("appr-yes", "op-life-yes", &recording).unwrap();
    assert_eq!(st(&paused, "state"), "paused");
    let payload = format!(
        r#"{{"actionType":"ledger.reconciliation_control.lifecycle","controlId":"{id}","lifecycle":"pause","reason":"{REASON}"}}"#
    );
    let hash: String = Sha256::digest(payload.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    let version = match at(&active, "version") {
        Json::Number(n) => format!("{n}"),
        other => panic!("{}", other.compact()),
    };
    assert_eq!(
        *recording.seen.lock().unwrap(),
        [Asked {
            approval_id: "appr-yes".to_owned(),
            operation_id: "op-life-yes".to_owned(),
            payload_hash: format!("sha256:{hash}"),
            target_service: "svc-ledger".to_owned(),
            target_id: "posting_reconciliation_control.lifecycle".to_owned(),
            expected_version: version,
            replay: None,
        }]
    );
    // An illegal move is refused before identity is asked, so it spends no approval.
    let illegal = pause("appr-again", &k.next_op(), &recording).unwrap_err();
    assert_eq!(code(&illegal), STATE_ILLEGAL);
    assert_eq!(recording.seen.lock().unwrap().len(), 1);
}

#[test]
fn opens_no_run_on_a_control_paused_after_it_was_read_and_still_finishes_a_run_that_had_opened() {
    let Some(k) = Kit::new() else { return };
    let defined = k
        .define(&body(
            r#"{"template":"threshold","accountSet":{"mode":"query","ownerIdPrefix":"abcdeaaa-5555-4555-8555-"},
                "schedule":{"cadence":"hourly","minute":0},"severity":"warning","tolerance":{"default":"0"},
                "threshold":{"bound":"min","byAsset":{"USDT":"0"}},"reason":"$R"}"#,
            &[],
        ))
        .unwrap();
    let id = st(&defined, "id");
    k.update(&body(
        r#"{"controlId":"$ID","reason":"$R","activate":true}"#,
        &[("$ID", &id)],
    ))
    .unwrap();
    // The pause commits while the run is between its read and its insert (here: while identity answers).
    let pausing = Pausing {
        url: k.db.url.clone(),
        control_id: id.clone(),
        inner: k.approvals.clone(),
    };
    let refused = k
        .run_with(
            &pausing,
            &body(
                r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-race","operationId":"$OP"}"#,
                &[("$ID", &id), ("$OP", &k.next_op())],
            ),
            &Unset,
        )
        .unwrap_err();
    assert_eq!(code(&refused), STATE_ILLEGAL);
    assert_eq!(k.run_count(&id), 0);

    // A run that opened before the pause is answered on retry, not stranded.
    let set_state = |state: &str| {
        k.sql()
            .execute(
                "UPDATE reconciliation_controls SET state = $2, version = version + 1 WHERE id = $1::text::uuid",
                &[&id, &state],
            )
            .unwrap();
    };
    set_state("active");
    let op = k.next_op();
    let run = || {
        k.run(&body(
            r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-done","operationId":"$OP"}"#,
            &[("$ID", &id), ("$OP", &op)],
        ))
        .unwrap()
    };
    let first = run();
    set_state("paused");
    let again = run();
    assert_eq!(canon(&again), canon(&first));
    k.sql()
        .execute(
            "UPDATE reconciliation_control_runs SET status = 'started' WHERE id = $1::text::uuid",
            &[&st(&first, "id")],
        )
        .unwrap();
    let resumed = run();
    assert_eq!(st(&resumed, "id"), st(&first, "id"));
    assert_ne!(st(&resumed, "status"), "started");
}

#[test]
fn catches_a_cached_balance_the_entries_do_not_explain_on_a_run_now() {
    let Some(k) = Kit::new() else { return };
    // The whole book of the TypeScript file holds the margin case's one-sided rows too; they are planted here.
    k.one_sided_usdt(
        "abcdeaaa-1111-4111-8111-000000000010",
        (
            "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01",
            "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02",
        ),
    );
    let drifted = k.insert_account("abcdeaaa-2222-4222-8222-000000000001");
    k.sql()
        .execute(
            "UPDATE accounts SET balance = 5 WHERE id = $1::text::uuid",
            &[&drifted],
        )
        .unwrap();
    let run = k
        .run(&body(
            r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-drift","operationId":"$OP"}"#,
            &[("$ID", REPLAY), ("$OP", &k.next_op())],
        ))
        .unwrap();
    assert_eq!(st(&run, "status"), "FAIL");
    // The row observes the summed size of each USDT account's drift against 0: this account's 5 on top of the one-sided
    // fixture rows.
    assert_match(at(&run, "assets"), r#"[{"assetId":"USDT","expected":"0"}]"#);
    assert!(amt(&st(&arr(&run, "assets")[0], "observed")) >= amt("5"));
}

#[test]
fn leaves_an_account_created_and_funded_after_read_at_out_of_every_side_and_its_counter_leg_at_read_at_the_total_stays_0()
 {
    let Some(k) = Kit::new() else { return };
    // Whole-book controls: an earlier TypeScript case leaves one-sided USDT rows, planted here, so each run is judged on
    // its BTC row alone.
    k.one_sided_usdt(
        "abcdeaaa-1111-4111-8111-000000000010",
        (
            "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01",
            "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02",
        ),
    );
    let tick = || pause(5);
    let fund = |user: &str, rail_ref: &str| k.fund(user, "BTC", "7", "test", rail_ref);
    // The first deposit makes the rail boundary account, so the counter-leg exists before read_at.
    fund("abcdeaaa-4444-4444-8444-000000000001", "recon-snap-1");
    let zero =
        r#"{"assetId":"BTC","observed":"0","expected":"0","difference":"0","tolerance":"0"}"#;
    let open = |control: &str, approval: &str| {
        let op = k.next_op();
        let run = k
            .run(&body(
                r#"{"controlId":"$ID","reason":"$R","approvalId":"$AP","operationId":"$OP"}"#,
                &[("$ID", control), ("$AP", approval), ("$OP", &op)],
            ))
            .unwrap();
        assert_equal(asset(&run, "BTC"), zero);
        (run, op)
    };
    let netting = open(NETTING, "appr-snap-1");
    let replay = open(REPLAY, "appr-snap-2");
    // Hold both runs at one read_at, on a millisecond as the driver reads it, with the deposits strictly either side. The
    // instant is read once: clock_timestamp() in the UPDATE itself is taken per row, so the two runs could land a
    // millisecond apart and the netting run be judged against the replay run's instant (#6796).
    tick();
    let read_at = read_database_now(&k.store).unwrap();
    let read_at_iso = Instant(read_at).iso();
    let stamped: Vec<i64> = k
        .sql()
        .query(
            "UPDATE reconciliation_control_runs
                SET status = 'started', phase = '', error_code = '', finished_at = NULL, read_at = $1::text::timestamptz
              WHERE id = ANY($2::text[]::uuid[])
             RETURNING floor(extract(epoch FROM read_at) * 1000)::int8",
            &[&read_at_iso, &vec![st(&netting.0, "id"), st(&replay.0, "id")]],
        )
        .unwrap()
        .iter()
        .map(|r| r.get(0))
        .collect();
    assert_eq!(stamped, [read_at, read_at]);
    tick();
    fund("abcdeaaa-4444-4444-8444-000000000002", "recon-snap-2");
    let legs: Vec<(String, i64, String)> = k
        .sql()
        .query(
            "SELECT a.id::text, floor(extract(epoch FROM a.created_at) * 1000)::int8, a.owner_id
               FROM ledger_entries e JOIN ledger_tx t ON t.id = e.tx_id JOIN accounts a ON a.id = e.account_id
              WHERE t.idempotency_key LIKE '%recon-snap-2%'",
            &[],
        )
        .unwrap()
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get(2)))
        .collect();
    assert_eq!(legs.len(), 2);
    let fresh = legs
        .iter()
        .find(|l| l.2 == "abcdeaaa-4444-4444-8444-000000000002")
        .unwrap();
    let boundary = legs.iter().find(|l| l.0 != fresh.0).unwrap();
    // `created_at` keeps microseconds; the TypeScript reads it as a millisecond `Date`, as the floor does here.
    assert!(fresh.1 > read_at, "{} after {read_at}", fresh.1);
    assert!(boundary.1 < read_at, "{} before {read_at}", boundary.1);

    let again = |control: &str, approval: &str, op: &str| {
        k.run(&body(
            r#"{"controlId":"$ID","reason":"$R","approvalId":"$AP","operationId":"$OP"}"#,
            &[("$ID", control), ("$AP", approval), ("$OP", op)],
        ))
        .unwrap()
    };
    // The run resumes after the deposit, at the current instant: the fresh account is in no side, the boundary is counted
    // at read_at, and the BTC total is exactly 0.
    let resumed = again(NETTING, "appr-snap-3", &netting.1);
    assert_eq!(st(&resumed, "id"), st(&netting.0, "id"));
    assert_ne!(st(&resumed, "status"), "started");
    assert_equal(asset(&resumed, "BTC"), zero);
    assert!(strings(&resumed, "accounts").contains(&boundary.0));
    assert!(!strings(&resumed, "accounts").contains(&fresh.0));
    assert_eq!(st(&resumed, "sources.ledger.asOf"), read_at_iso);

    // The replay reports balance_after against the entries at read_at, and checks the cached column against the entries
    // on its snapshot: no drift from a deposit that landed after read_at.
    let replayed = again(REPLAY, "appr-snap-4", &replay.1);
    assert_eq!(st(&replayed, "id"), st(&replay.0, "id"));
    assert_ne!(st(&replayed, "status"), "started");
    assert_equal(asset(&replayed, "BTC"), zero);
    assert!(!strings(&replayed, "accounts").contains(&fresh.0));

    // A past run at that read_at agrees with the resumed run.
    let past = k
        .run(&body(
            r#"{"controlId":"$ID","reason":"$R","asOf":"$AT","margin":"0","approvalId":"appr-snap-5","operationId":"$OP"}"#,
            &[("$ID", NETTING), ("$AT", &read_at_iso), ("$OP", &k.next_op())],
        ))
        .unwrap();
    assert!(strings(&past, "accounts").contains(&boundary.0));
    assert!(!strings(&past, "accounts").contains(&fresh.0));
    assert_equal(asset(&past, "BTC"), zero);
}

/// #11657: a past run reads the sequence prefix committed by `asOf`, as the chain walk does (#10098). The second deposit's
/// clock ran behind the first's, so picking rows by their own `posted_at` would take the third post's `balance_after`
/// (which already counts the second) against a sum that skips the second, and fail a valid book.
#[test]
fn a_past_run_reads_the_sequence_prefix_so_a_post_whose_clock_ran_behind_never_fails_a_valid_book_11657()
 {
    let Some(k) = Kit::new() else { return };
    const CUT: i64 = 1_795_000_000_001;
    const USER: &str = "abcdeaaa-6666-4666-8666-000000000001";
    type Clock = fn() -> i64;
    let posts: [(&str, Clock); 3] = [
        ("recon-seq-1", || CUT - 2),
        ("recon-seq-2", || CUT + 1),
        ("recon-seq-3", || CUT - 1),
    ];
    for (rail_ref, clock) in posts {
        k.fund_on(USER, "ETH", "7", "test", rail_ref, clock);
    }
    let user = k.user_account(USER, "ETH");
    let defined = k
        .define(&body(
            r#"{"template":"ledger_invariant","accountSet":{"mode":"explicit","accountIds":["$U"]},
                "schedule":{"cadence":"daily","hour":0,"minute":0},"severity":"info","tolerance":{"default":"0"},
                "reason":"$R","activate":true}"#,
            &[("$U", &user)],
        ))
        .unwrap();
    let past = k
        .run(&body(
            r#"{"controlId":"$ID","reason":"$R","asOf":"$AT","margin":"0","approvalId":"appr-seq","operationId":"$OP"}"#,
            &[
                ("$ID", &st(&defined, "id")),
                ("$AT", &Instant(CUT).iso()),
                ("$OP", &k.next_op()),
            ],
        ))
        .unwrap();
    // Only the first deposit is before the cut: its balance_after and its summed entries both read 7.
    assert_eq!(strings(&past, "accounts"), [user]);
    assert_equal(
        asset(&past, "ETH"),
        r#"{"assetId":"ETH","observed":"7","expected":"7","difference":"0","tolerance":"0"}"#,
    );
    assert_eq!(st(&past, "status"), "PASS");
}

#[test]
fn runs_an_operator_ledger_invariant_as_replay_only_and_passes_a_healthy_subset() {
    let Some(k) = Kit::new() else { return };
    let holder = k.insert_account("abcdeaaa-3333-4333-8333-000000000001");
    let defined = k
        .define(&body(
            r#"{"template":"ledger_invariant","accountSet":{"mode":"explicit","accountIds":["$A"]},
                "schedule":{"cadence":"daily","hour":0,"minute":0},"severity":"info","tolerance":{"default":"0"},
                "reason":"$R","activate":true}"#,
            &[("$A", &holder)],
        ))
        .unwrap();
    assert_equal(
        at(&defined, "checkKind"),
        r#"{"status":"set","value":"replay"}"#,
    );
    let run = k
        .run(&body(
            r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-subset","operationId":"$OP"}"#,
            &[("$ID", &st(&defined, "id")), ("$OP", &k.next_op())],
        ))
        .unwrap();
    assert_eq!(st(&run, "status"), "PASS");
}

#[test]
fn reads_an_empty_set_as_nothing_to_compare_never_pass_and_counts_what_a_pass_compared_owner_288() {
    let Some(k) = Kit::new() else { return };
    // Planted fault: a control whose set holds no account. Before OWNER 288 it folded an empty asset list to PASS.
    let empty = k
        .define(&body(
            r#"{"template":"ledger_invariant","accountSet":{"mode":"query","ownerIdPrefix":"abcdeaaa-7777-4777-8777-"},
                "schedule":{"cadence":"daily","hour":0,"minute":0},"severity":"info","tolerance":{"default":"0"},
                "reason":"$R","activate":true}"#,
            &[],
        ))
        .unwrap();
    let id = st(&empty, "id");
    let run = || {
        k.run(&body(
            r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-empty","operationId":"$OP"}"#,
            &[("$ID", &id), ("$OP", &k.next_op())],
        ))
        .unwrap()
    };
    let nothing = run();
    assert_eq!(st(&nothing, "status"), "NOTHING_TO_COMPARE");
    assert_eq!(at(&nothing, "compared"), &Json::int(0));
    assert!(arr(&nothing, "assets").is_empty());
    // Stored as it was judged: a fresh read of the run list shows the same word and count.
    let stored = k
        .list_runs(&body(r#"{"controlId":"$ID"}"#, &[("$ID", &id)]))
        .unwrap();
    let seen: Vec<(String, Json)> = arr(&stored, "runs")
        .iter()
        .map(|r| (st(r, "status"), at(r, "compared").clone()))
        .collect();
    assert_eq!(seen, [("NOTHING_TO_COMPARE".to_owned(), Json::int(0))]);

    // One account in the set: one record compared, no difference, PASS.
    let holder = k.insert_account("abcdeaaa-7777-4777-8777-000000000001");
    let one = run();
    assert!(
        holder.len() == 36
            && holder
                .chars()
                .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase() || c == '-')
    );
    assert_eq!(st(&one, "status"), "PASS");
    assert_eq!(at(&one, "compared"), &Json::int(1));
}

#[test]
fn names_a_threshold_asset_no_account_holds_as_a_missing_ledger_side_fail_never_a_zero_owner_288() {
    let Some(k) = Kit::new() else { return };
    let holder = k.insert_account("abcdeaaa-8888-4888-8888-000000000001");
    let defined = k
        .define(&body(
            r#"{"template":"threshold","accountSet":{"mode":"explicit","accountIds":["$A"]},
                "schedule":{"cadence":"daily","hour":0,"minute":0},"severity":"info","tolerance":{"default":"0"},
                "threshold":{"bound":"max","byAsset":{"USDC":"1","USDT":"1"}},"reason":"$R","activate":true}"#,
            &[("$A", &holder)],
        ))
        .unwrap();
    let run = k
        .run(&body(
            r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-missing","operationId":"$OP"}"#,
            &[("$ID", &st(&defined, "id")), ("$OP", &k.next_op())],
        ))
        .unwrap();
    assert_eq!(st(&run, "status"), "FAIL");
    assert_equal(at(&run, "phase"), r#"{"status":"set","value":"missing"}"#);
    assert_equal(
        at(&run, "assets"),
        r#"[{"assetId":"USDC","observed":"unset","expected":"1","difference":"unset","tolerance":"0","missing":"ledger"},
            {"assetId":"USDT","observed":"0","expected":"1","difference":"0","tolerance":"0"}]"#,
    );
    assert_eq!(at(&run, "compared"), &Json::int(1));
}

#[test]
fn fails_a_replay_now_when_two_accounts_drift_by_amounts_that_cancel_in_the_asset_total() {
    let Some(k) = Kit::new() else { return };
    let funded = |user: &str| {
        k.fund(user, "ETH", "5", "test", &format!("recon-cancel-{user}"));
        k.user_account(user, "ETH")
    };
    let up = funded("abcdeaaa-5555-4555-8555-000000000001");
    let down = funded("abcdeaaa-5555-4555-8555-000000000002");
    let defined = k
        .define(&body(
            r#"{"template":"ledger_invariant","accountSet":{"mode":"explicit","accountIds":["$U","$D"]},
                "schedule":{"cadence":"daily","hour":0,"minute":0},"severity":"info","tolerance":{"default":"0"},
                "reason":"$R","activate":true}"#,
            &[("$U", &up), ("$D", &down)],
        ))
        .unwrap();
    let mut c = k.sql();
    c.execute(
        "UPDATE accounts SET balance = balance + 3 WHERE id = $1::text::uuid",
        &[&up],
    )
    .unwrap();
    c.execute(
        "UPDATE accounts SET balance = balance - 3 WHERE id = $1::text::uuid",
        &[&down],
    )
    .unwrap();
    let run = k
        .run(&body(
            r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-cancel","operationId":"$OP"}"#,
            &[("$ID", &st(&defined, "id")), ("$OP", &k.next_op())],
        ))
        .unwrap();
    assert_eq!(st(&run, "status"), "FAIL");
    // Each account drifts by 3; the asset row observes the summed size, 6, against 0.
    assert_match(
        at(&run, "assets"),
        r#"[{"assetId":"ETH","observed":"6","expected":"0","difference":"6"}]"#,
    );
}

/// #12413: a past replay compares each account's `balance_after` against its entries, never per-asset sums alone, so
/// opposite per-account errors (+5 and -5) cannot cancel.
#[test]
fn fails_a_past_replay_when_two_accounts_balance_after_errors_cancel_in_the_asset_total_12413() {
    let Some(k) = Kit::new() else { return };
    const CUT: i64 = 1_795_000_000_000;
    let funded = |user: &str| {
        k.fund_on(
            user,
            "USDT",
            "100",
            "test",
            &format!("recon-past-cancel-{user}"),
            || CUT - 1_000,
        );
        k.user_account(user, "USDT")
    };
    let a = funded("abcdeaaa-5555-4555-8555-000000000101");
    let b = funded("abcdeaaa-5555-4555-8555-000000000102");
    let defined = k
        .define(&body(
            r#"{"template":"ledger_invariant","accountSet":{"mode":"explicit","accountIds":["$A","$B"]},
                "schedule":{"cadence":"daily","hour":0,"minute":0},"severity":"info","tolerance":{"default":"0"},
                "reason":"$R","activate":true}"#,
            &[("$A", &a), ("$B", &b)],
        ))
        .unwrap();
    let mut c = k.sql();
    c.batch_execute("ALTER TABLE ledger_entries DISABLE TRIGGER ledger_entries_immutable")
        .unwrap();
    c.execute(
        "UPDATE ledger_entries SET balance_after = balance_after + 5 WHERE account_id = $1::text::uuid",
        &[&a],
    )
    .unwrap();
    c.execute(
        "UPDATE ledger_entries SET balance_after = balance_after - 5 WHERE account_id = $1::text::uuid",
        &[&b],
    )
    .unwrap();
    c.batch_execute("ALTER TABLE ledger_entries ENABLE TRIGGER ledger_entries_immutable")
        .unwrap();

    let past = k
        .run(&body(
            r#"{"controlId":"$ID","reason":"$R","asOf":"$AT","margin":"0","approvalId":"appr-past-cancel","operationId":"$OP"}"#,
            &[
                ("$ID", &st(&defined, "id")),
                ("$AT", &Instant(CUT).iso()),
                ("$OP", &k.next_op()),
            ],
        ))
        .unwrap();
    assert_eq!(st(&past, "status"), "FAIL");
    assert_equal(
        at(&past, "phase"),
        r#"{"status":"set","value":"invariant"}"#,
    );
    assert_equal(
        at(&past, "assets"),
        r#"[{"assetId":"USDT","observed":"10","expected":"0","difference":"10","tolerance":"0"}]"#,
    );

    // The same cancelling balance_after corruption fails at the current instant too even when accounts.balance matches.
    let now = k
        .run(&body(
            r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-now-cancel-ba","operationId":"$OP"}"#,
            &[("$ID", &st(&defined, "id")), ("$OP", &k.next_op())],
        ))
        .unwrap();
    assert_eq!(st(&now, "status"), "FAIL");
    assert_equal(at(&now, "phase"), r#"{"status":"set","value":"invariant"}"#);
    assert_equal(
        at(&now, "assets"),
        r#"[{"assetId":"USDT","observed":"10","expected":"0","difference":"10","tolerance":"0"}]"#,
    );
}

/// #12413: drifts under tolerance on individual accounts are summed per asset before comparing against tolerance,
/// both for cached balances at the current instant and for `balance_after` at a past instant; a single account drifting
/// above tolerance still fails as today.
#[test]
fn fails_a_replay_when_many_account_drifts_under_tolerance_sum_past_tolerance_12413() {
    let Some(k) = Kit::new() else { return };
    const CUT: i64 = 1_795_000_000_000;
    let mut ids = Vec::with_capacity(12);
    for i in 0..12 {
        let user = format!("abcdeaaa-5555-4555-8555-0000000002{i:02}");
        k.fund_on(
            &user,
            "USDT",
            "100",
            "test",
            &format!("recon-small-drift-{i}"),
            || CUT - 1_000,
        );
        ids.push(k.user_account(&user, "USDT"));
    }
    let ids_json = ids
        .iter()
        .map(|id| format!(r#""{id}""#))
        .collect::<Vec<_>>()
        .join(",");
    let defined = k
        .define(&body(
            r#"{"template":"ledger_invariant","accountSet":{"mode":"explicit","accountIds":[$IDS]},
                "schedule":{"cadence":"daily","hour":0,"minute":0},"severity":"info","tolerance":{"default":"0.01"},
                "reason":"$R","activate":true}"#,
            &[("$IDS", &ids_json)],
        ))
        .unwrap();
    let control_id = st(&defined, "id");

    // Two accounts drifting by 0.004 each (sum 0.008 <= 0.01) stay within tolerance.
    let mut c = k.sql();
    c.execute(
        "UPDATE accounts SET balance = balance + 0.004 WHERE id = $1::text::uuid",
        &[&ids[0]],
    )
    .unwrap();
    c.execute(
        "UPDATE accounts SET balance = balance - 0.004 WHERE id = $1::text::uuid",
        &[&ids[1]],
    )
    .unwrap();
    let within = k
        .run(&body(
            r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-small-within","operationId":"$OP"}"#,
            &[("$ID", &control_id), ("$OP", &k.next_op())],
        ))
        .unwrap();
    assert_eq!(st(&within, "status"), "PASS");

    // Twelve accounts each drifting by 0.009 (individually < 0.01, alternating signs) sum to 0.108 > 0.01 and fail.
    for (i, id) in ids.iter().enumerate() {
        let bal = if i % 2 == 0 { "100.009" } else { "99.991" };
        c.execute(
            "UPDATE accounts SET balance = $2::text::numeric WHERE id = $1::text::uuid",
            &[id, &bal],
        )
        .unwrap();
    }
    let now_many = k
        .run(&body(
            r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-small-now","operationId":"$OP"}"#,
            &[("$ID", &control_id), ("$OP", &k.next_op())],
        ))
        .unwrap();
    assert_eq!(st(&now_many, "status"), "FAIL");
    assert_equal(
        at(&now_many, "phase"),
        r#"{"status":"set","value":"invariant"}"#,
    );
    assert_equal(
        at(&now_many, "assets"),
        r#"[{"assetId":"USDT","observed":"0.108","expected":"0","difference":"0.108","tolerance":"0.01"}]"#,
    );

    // Same pattern in `balance_after` at a past instant (with cached balances restored) fails too.
    c.batch_execute("ALTER TABLE ledger_entries DISABLE TRIGGER ledger_entries_immutable")
        .unwrap();
    for (i, id) in ids.iter().enumerate() {
        let ba = if i % 2 == 0 { "100.009" } else { "99.991" };
        c.execute(
            "UPDATE accounts SET balance = 100 WHERE id = $1::text::uuid",
            &[id],
        )
        .unwrap();
        c.execute(
            "UPDATE ledger_entries SET balance_after = $2::text::numeric WHERE account_id = $1::text::uuid",
            &[id, &ba],
        )
        .unwrap();
    }
    c.batch_execute("ALTER TABLE ledger_entries ENABLE TRIGGER ledger_entries_immutable")
        .unwrap();
    let past_many = k
        .run(&body(
            r#"{"controlId":"$ID","reason":"$R","asOf":"$AT","margin":"0","approvalId":"appr-small-past","operationId":"$OP"}"#,
            &[
                ("$ID", &control_id),
                ("$AT", &Instant(CUT).iso()),
                ("$OP", &k.next_op()),
            ],
        ))
        .unwrap();
    assert_eq!(st(&past_many, "status"), "FAIL");
    assert_equal(
        at(&past_many, "phase"),
        r#"{"status":"set","value":"invariant"}"#,
    );
    assert_equal(
        at(&past_many, "assets"),
        r#"[{"assetId":"USDT","observed":"0.108","expected":"0","difference":"0.108","tolerance":"0.01"}]"#,
    );

    // Single account drift above tolerance at the current instant still fails as today.
    let single_user = "abcdeaaa-5555-4555-8555-000000000299";
    k.fund(single_user, "USDT", "100", "test", "recon-single-drift");
    let single_id = k.user_account(single_user, "USDT");
    let single_ctrl = k
        .define(&body(
            r#"{"template":"ledger_invariant","accountSet":{"mode":"explicit","accountIds":["$A"]},
                "schedule":{"cadence":"daily","hour":0,"minute":0},"severity":"info","tolerance":{"default":"0.01"},
                "reason":"$R","activate":true}"#,
            &[("$A", &single_id)],
        ))
        .unwrap();
    c.execute(
        "UPDATE accounts SET balance = 105 WHERE id = $1::text::uuid",
        &[&single_id],
    )
    .unwrap();
    let single_run = k
        .run(&body(
            r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-single-drift","operationId":"$OP"}"#,
            &[("$ID", &st(&single_ctrl, "id")), ("$OP", &k.next_op())],
        ))
        .unwrap();
    assert_eq!(st(&single_run, "status"), "FAIL");
    assert_equal(
        at(&single_run, "phase"),
        r#"{"status":"set","value":"invariant"}"#,
    );
    assert_equal(
        at(&single_run, "assets"),
        r#"[{"assetId":"USDT","observed":"5","expected":"0","difference":"5","tolerance":"0.01"}]"#,
    );
}

#[test]
fn reconciles_one_rails_boundary_against_that_rails_own_statement_equal_is_pass_a_gap_is_fail_a_blank_url_is_unset_with_its_code()
 {
    let Some(k) = Kit::new() else { return };
    // Two rails take deposits; the control over recon-rail must count its boundary alone (-7), never recon-other's.
    k.fund(
        "abcdeaaa-8888-4888-8888-000000000001",
        "USDT",
        "7",
        "recon-rail",
        "recon-rail-1",
    );
    k.fund(
        "abcdeaaa-8888-4888-8888-000000000002",
        "USDT",
        "4",
        "recon-other",
        "recon-other-1",
    );
    let defined = k
        .define(&body(
            r#"{"template":"outside_balance","accountSet":{"mode":"query","rail":"recon-rail","assetId":"USDT"},
                "schedule":{"cadence":"daily","hour":0,"minute":0},"severity":"critical","tolerance":{"default":"0"},
                "reason":"$R","activate":true}"#,
            &[],
        ))
        .unwrap();
    let id = st(&defined, "id");
    let amount = Arc::new(Mutex::new("-7".to_owned()));
    let asked: Arc<Mutex<Vec<Query>>> = Arc::new(Mutex::new(Vec::new()));
    let base = {
        let (amount, asked) = (amount.clone(), asked.clone());
        serve(move |req| {
            match req.path.as_str() {
            "/statement" => {
                let mut q = req.query.clone();
                q.sort();
                asked.lock().unwrap().push(q);
                // The statement lists every asset on the rail; the control is scoped to USDT and judges USDT alone.
                ok(format!(
                    r#"{{"source":"rail","rail":"{}","asOf":"2026-01-01T00:00:00.000Z","balances":[{{"assetId":"USDT","amount":"{}"}},{{"assetId":"BTC","amount":"-3"}}]}}"#,
                    req.query("rail").unwrap_or_default(),
                    amount.lock().unwrap()
                ))
            }
            "/book" => ok(
                r#"{"source":"rail","asOf":"2026-01-01T00:00:00.000Z","balances":[{"assetId":"USDT","amount":"-7"}]}"#
                    .to_owned(),
            ),
            _ => (404, Vec::new(), "{}".to_owned()),
        }
        })
    };
    let statement = format!("{base}/statement");
    let run = |sources: &Http| {
        k.run_from(
            &body(
                r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-rail","operationId":"$OP"}"#,
                &[("$ID", &id), ("$OP", &k.next_op())],
            ),
            sources,
        )
        .unwrap()
    };
    let rail_urls = http(None, &[("recon-rail", &statement)], None);
    let pass = run(&rail_urls);
    assert_match(
        &pass,
        r#"{"status":"PASS","outsideSide":"snapshot","sources":{"outside":{"asOf":"2026-01-01T00:00:00.000Z"}}}"#,
    );
    assert_equal(
        at(&pass, "assets"),
        r#"[{"assetId":"USDT","observed":"-7","expected":"-7","difference":"0","tolerance":"0"}]"#,
    );
    assert_eq!(arr(&pass, "accounts").len(), 1);
    assert_eq!(
        *asked.lock().unwrap(),
        [pairs(&[
            ("asOf", &st(&pass, "readAt")),
            ("rail", "recon-rail")
        ])]
    );

    // The outside side is one cent short of the boundary: FAIL to the cent, never rounded away.
    *amount.lock().unwrap() = "-6.99".to_owned();
    let fail = run(&rail_urls);
    assert_eq!(st(&fail, "status"), "FAIL");
    assert_match(
        at(&fail, "assets"),
        r#"[{"assetId":"USDT","observed":"-7","expected":"-6.99"}]"#,
    );
    assert_ne!(
        amt(&st(&arr(&fail, "assets")[0], "difference")),
        Amount::ZERO
    );

    // No URL for this rail: UNSET with the typed code, even when the whole-book snapshot URL is set and would match.
    let unset = run(&http(
        Some(&format!("{base}/book")),
        &[("recon-other", &statement)],
        None,
    ));
    assert_match(
        &unset,
        &format!(
            r#"{{"status":"UNSET","outsideSide":"unset","errorCode":{{"status":"set","value":"{RAIL_SOURCE_UNSET}"}}}}"#
        ),
    );
    assert!(
        arr(&unset, "assets")
            .iter()
            .all(|a| st(a, "expected") == "unset")
    );
    assert_eq!(asked.lock().unwrap().len(), 2);

    // A rail names its boundary itself: an owner type, an owner id prefix or a kind other than available beside it is refused.
    for clash in [
        r#""ownerType":"user""#,
        r#""ownerIdPrefix":"rail:""#,
        r#""kind":"hold""#,
    ] {
        let refused = k.define(&body(
            &format!(
                r#"{{"template":"outside_balance","accountSet":{{"mode":"query","rail":"recon-rail",{clash}}},
                    "schedule":{{"cadence":"daily","hour":0,"minute":0}},"severity":"critical","tolerance":{{"default":"0"}},
                    "reason":"$R","activate":true}}"#
            ),
            &[],
        ));
        assert!(refused.is_err(), "{clash}: {refused:?}");
    }
}

/// What the TEST venue and partner report: each one's USDT figure, or none published (`None`), and its status.
struct Reported {
    venue: Option<String>,
    partner: Option<String>,
    status: u16,
    as_of: String,
}

#[test]
fn reconciles_our_own_records_at_a_venue_and_a_partner_against_each_ones_report_for_the_instant_not_reported_is_never_a_match()
 {
    let Some(k) = Kit::new() else { return };
    // Our own records: the venue owes us 5 in builder fees, the partner 3 in fees; another venue's 2 is not this control's.
    k.post_own(
        "builder-fee:recon-v:acct:fill-1",
        "trade",
        "trade.builder_fee.earned",
        "fees:builder",
        "venue-builder-fee:recon-v",
        "5",
    );
    k.post_own(
        "partner-fee:earned:recon-p:pay-1",
        "merchant",
        "partner_fee.earned",
        "fees:merchant",
        "partner-fee-receivable:recon-p",
        "3",
    );
    k.post_own(
        "builder-fee:recon-x:acct:fill-1",
        "trade",
        "trade.builder_fee.earned",
        "fees:builder",
        "venue-builder-fee:recon-x",
        "2",
    );
    let defined = k
        .define(&body(
            r#"{"template":"outside_balance","accountSet":{"mode":"query","reports":{"venue":"recon-v","partner":"recon-p"}},
                "schedule":{"cadence":"daily","hour":0,"minute":0},"severity":"critical","tolerance":{"default":"0"},
                "reason":"$R","activate":true}"#,
            &[],
        ))
        .unwrap();
    let id = st(&defined, "id");
    let state = Arc::new(Mutex::new(Reported {
        venue: Some("-5".to_owned()),
        partner: Some("-3".to_owned()),
        status: 200,
        as_of: "2026-01-01T00:00:00.000Z".to_owned(),
    }));
    let asked: Arc<Mutex<Vec<Query>>> = Arc::new(Mutex::new(Vec::new()));
    let base = {
        let (state, asked) = (state.clone(), asked.clone());
        serve(move |req| {
            let mut q = req.query.clone();
            q.sort();
            asked.lock().unwrap().push(q);
            let s = state.lock().unwrap();
            let reporter = req.query("reporter").unwrap_or_default();
            let place = req.query("place").unwrap_or_default();
            let figure = if reporter == "venue" {
                &s.venue
            } else {
                &s.partner
            };
            let body = match figure {
                Some(amount) => format!(
                    r#"{{"source":"report","reporter":"{reporter}","place":"{place}","asOf":"{}","balances":[{{"assetId":"USDT","amount":"{amount}"}}]}}"#,
                    s.as_of
                ),
                None => format!(
                    r#"{{"source":"report","reporter":"{reporter}","place":"{place}","reported":false}}"#
                ),
            };
            (s.status, Vec::new(), body)
        })
    };
    let report = format!("{base}/report");
    let both = reporting(&[("venue", &report), ("partner", &report)]);
    let run = |sources: &Http| {
        k.run_from(
            &body(
                r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-report","operationId":"$OP"}"#,
                &[("$ID", &id), ("$OP", &k.next_op())],
            ),
            sources,
        )
        .unwrap()
    };

    // Both report what the ledger records: PASS, each side with its own as-of and its own accounts.
    let pass = run(&both);
    assert_match(&pass, r#"{"status":"PASS","outsideSide":"snapshot"}"#);
    assert_equal(
        at(&pass, "assets"),
        r#"[{"assetId":"USDT","observed":"-8","expected":"-8","difference":"0","tolerance":"0"}]"#,
    );
    assert_equal(
        at(&pass, "reports"),
        r#"[{"reporter":"venue","place":"recon-v","asOf":"2026-01-01T00:00:00.000Z",
             "assets":[{"assetId":"USDT","observed":"-5","expected":"-5","difference":"0","tolerance":"0"}]},
            {"reporter":"partner","place":"recon-p","asOf":"2026-01-01T00:00:00.000Z",
             "assets":[{"assetId":"USDT","observed":"-3","expected":"-3","difference":"0","tolerance":"0"}]}]"#,
    );
    assert_eq!(arr(&pass, "accounts").len(), 2);
    let read_at = st(&pass, "readAt");
    assert_eq!(
        *asked.lock().unwrap(),
        [
            pairs(&[
                ("asOf", &read_at),
                ("place", "recon-v"),
                ("reporter", "venue")
            ]),
            pairs(&[
                ("asOf", &read_at),
                ("place", "recon-p"),
                ("reporter", "partner")
            ]),
        ]
    );
    // The run as the list shows it, re-read from its row, keeps each side.
    let listed = k
        .list_runs(&body(r#"{"controlId":"$ID"}"#, &[("$ID", &id)]))
        .unwrap();
    assert_eq!(
        at(&arr(&listed, "runs")[0], "reports"),
        at(&pass, "reports")
    );

    // One unit over at the venue and one under at the partner: the sums agree, the places do not. FAIL, never cancelled.
    {
        let mut s = state.lock().unwrap();
        s.venue = Some("-6".to_owned());
        s.partner = Some("-2".to_owned());
    }
    let cancelled = run(&both);
    assert_match(
        &cancelled,
        r#"{"status":"FAIL","phase":{"status":"set","value":"outside"}}"#,
    );
    assert_equal(
        at(&cancelled, "assets"),
        r#"[{"assetId":"USDT","observed":"-8","expected":"-8","difference":"0","tolerance":"0"}]"#,
    );
    assert_match(
        at(&cancelled, "reports"),
        r#"[{"assets":[{"difference":"1"}]},{"assets":[{"difference":"-1"}]}]"#,
    );

    // The partner has published no report for the instant: "not reported", UNSET with its code, never a match.
    {
        let mut s = state.lock().unwrap();
        s.venue = Some("-5".to_owned());
        s.partner = None;
    }
    let silent = run(&both);
    assert_match(
        &silent,
        &format!(
            r#"{{"status":"UNSET","outsideSide":"unset","errorCode":{{"status":"set","value":"{NOT_REPORTED}"}}}}"#
        ),
    );
    assert_eq!(
        st(&arr(&silent, "reports")[0], "asOf"),
        "2026-01-01T00:00:00.000Z"
    );
    assert_eq!(st(&arr(&silent, "reports")[1], "asOf"), "not_reported");
    assert!(
        arr(&silent, "assets")
            .iter()
            .all(|a| st(a, "expected") == "unset")
    );

    // No partner address: its side is unset, the run UNSET with no code.
    state.lock().unwrap().partner = Some("-3".to_owned());
    let unset = run(&reporting(&[("venue", &report)]));
    assert_match(
        &unset,
        r#"{"status":"UNSET","errorCode":{"status":"unset"}}"#,
    );
    assert_eq!(st(&arr(&unset, "reports")[1], "asOf"), "unset");

    // A report dated after the instant, or a report that cannot be read, is ERROR: never a balance.
    state.lock().unwrap().as_of = "2999-01-01T00:00:00.000Z".to_owned();
    let late = run(&both);
    assert_match(
        &late,
        &format!(
            r#"{{"status":"ERROR","outsideSide":"unavailable","errorCode":{{"status":"set","value":"{SOURCE_UNAVAILABLE}"}}}}"#
        ),
    );
    {
        let mut s = state.lock().unwrap();
        s.as_of = "2026-01-01T00:00:00.000Z".to_owned();
        s.status = 500;
    }
    assert_eq!(st(&run(&both), "status"), "ERROR");

    // Reports name their accounts themselves: an empty pair, a rail, an owner type, an owner id prefix or a kind other than
    // available beside them is refused.
    for clash in [
        r#""reports":{}"#,
        r#""reports":{"venue":"recon-v"},"rail":"recon-rail""#,
        r#""reports":{"venue":"recon-v"},"ownerType":"treasury""#,
        r#""reports":{"venue":"recon-v"},"ownerIdPrefix":"venue-""#,
        r#""reports":{"venue":"recon-v"},"kind":"hold""#,
        r#""reports":{"venue":"Recon V"}"#,
    ] {
        let refused = k.define(&body(
            &format!(
                r#"{{"template":"outside_balance","accountSet":{{"mode":"query",{clash}}},
                    "schedule":{{"cadence":"daily","hour":0,"minute":0}},"severity":"critical","tolerance":{{"default":"0"}},
                    "reason":"$R","activate":true}}"#
            ),
            &[],
        ));
        assert!(refused.is_err(), "{clash}: {refused:?}");
    }
}

#[test]
fn an_asset_omitted_from_an_outside_report_is_a_named_missing_break_and_never_turns_another_assets_break_into_unset()
 {
    let Some(k) = Kit::new() else { return };
    // Ledger holds 100 USDT and 1 BTC owed by venue `recon-omit` (treasury credits: -100 USDT, -1 BTC).
    k.post_own_asset(
        "builder-fee:recon-omit:acct:fill-usdt",
        "trade",
        "trade.builder_fee.earned",
        "fees:builder",
        "venue-builder-fee:recon-omit",
        ("USDT", "100"),
    );
    k.post_own_asset(
        "builder-fee:recon-omit:acct:fill-btc",
        "trade",
        "trade.builder_fee.earned",
        "fees:builder",
        "venue-builder-fee:recon-omit",
        ("BTC", "1"),
    );
    let defined = k
        .define(&body(
            r#"{"template":"outside_balance","accountSet":{"mode":"query","reports":{"venue":"recon-omit"}},
                "schedule":{"cadence":"daily","hour":0,"minute":0},"severity":"critical","tolerance":{"default":"0"},
                "reason":"$R","activate":true}"#,
            &[],
        ))
        .unwrap();
    let id = st(&defined, "id");
    let reported_usdt = Arc::new(Mutex::new(Some("-90".to_owned())));
    let base = {
        let reported_usdt = reported_usdt.clone();
        serve(move |req| {
            let reporter = req.query("reporter").unwrap_or_default();
            let place = req.query("place").unwrap_or_default();
            let body = match reported_usdt.lock().unwrap().as_deref() {
                Some(usdt) => format!(
                    r#"{{"source":"report","reporter":"{reporter}","place":"{place}","asOf":"2026-01-01T00:00:00.000Z","balances":[{{"assetId":"USDT","amount":"{usdt}"}}]}}"#
                ),
                None => format!(
                    r#"{{"source":"report","reporter":"{reporter}","place":"{place}","reported":false}}"#
                ),
            };
            (200, Vec::new(), body)
        })
    };
    let report = format!("{base}/report");
    let run = |sources: &Http| {
        k.run_from(
            &body(
                r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-omit","operationId":"$OP"}"#,
                &[("$ID", &id), ("$OP", &k.next_op())],
            ),
            sources,
        )
        .unwrap()
    };

    // Outside report says -90 USDT (10 out) and omits BTC: FAIL, never UNSET; BTC is named missing on the outside side.
    let broken = run(&reporting(&[("venue", &report)]));
    assert_match(
        &broken,
        r#"{"status":"FAIL","phase":{"status":"set","value":"outside"},"outsideSide":"snapshot","compared":1}"#,
    );
    assert_equal(
        at(&broken, "assets"),
        r#"[{"assetId":"BTC","observed":"-1","expected":"unset","difference":"unset","tolerance":"0","missing":"outside"},
            {"assetId":"USDT","observed":"-100","expected":"-90","difference":"-10","tolerance":"0"}]"#,
    );

    // Even when USDT agrees (-100), omitting BTC from a reported outside side is still FAIL naming missing: outside.
    *reported_usdt.lock().unwrap() = Some("-100".to_owned());
    let missing_only = run(&reporting(&[("venue", &report)]));
    assert_match(
        &missing_only,
        r#"{"status":"FAIL","phase":{"status":"set","value":"outside"},"outsideSide":"snapshot","compared":1}"#,
    );
    assert_equal(
        at(&missing_only, "assets"),
        r#"[{"assetId":"BTC","observed":"-1","expected":"unset","difference":"unset","tolerance":"0","missing":"outside"},
            {"assetId":"USDT","observed":"-100","expected":"-100","difference":"0","tolerance":"0"}]"#,
    );

    // When the whole source is unset (blank URL or not reported), the run still folds to UNSET with no missing break.
    let blank_url = run(&reporting(&[]));
    assert_match(
        &blank_url,
        r#"{"status":"UNSET","outsideSide":"unset","errorCode":{"status":"unset"}}"#,
    );
    assert!(
        arr(&blank_url, "assets")
            .iter()
            .all(|a| st(a, "expected") == "unset" && a.get("missing").is_none())
    );
    *reported_usdt.lock().unwrap() = None;
    let not_reported = run(&reporting(&[("venue", &report)]));
    assert_match(
        &not_reported,
        &format!(
            r#"{{"status":"UNSET","outsideSide":"unset","errorCode":{{"status":"set","value":"{NOT_REPORTED}"}}}}"#
        ),
    );
}

#[test]
fn a_reports_control_fails_on_a_proven_venue_break_or_omitted_asset_even_when_partner_is_unset_or_not_reported()
 {
    let Some(k) = Kit::new() else { return };
    // Ledger holds 1000 USDC and 1 BTC on venue `recon-vb`, and 500 USDC on partner `recon-pb`.
    k.post_own_asset(
        "builder-fee:recon-vb:acct:fill-usdc",
        "trade",
        "trade.builder_fee.earned",
        "fees:builder",
        "venue-builder-fee:recon-vb",
        ("USDC", "1000"),
    );
    k.post_own_asset(
        "builder-fee:recon-vb:acct:fill-btc",
        "trade",
        "trade.builder_fee.earned",
        "fees:builder",
        "venue-builder-fee:recon-vb",
        ("BTC", "1"),
    );
    k.post_own_asset(
        "partner-fee:earned:recon-pb:pay-usdc",
        "merchant",
        "partner_fee.earned",
        "fees:merchant",
        "partner-fee-receivable:recon-pb",
        ("USDC", "500"),
    );
    let defined = k
        .define(&body(
            r#"{"template":"outside_balance","accountSet":{"mode":"query","reports":{"venue":"recon-vb","partner":"recon-pb"}},
                "schedule":{"cadence":"daily","hour":0,"minute":0},"severity":"critical","tolerance":{"default":"0"},
                "reason":"$R","activate":true}"#,
            &[],
        ))
        .unwrap();
    let id = st(&defined, "id");

    #[derive(Clone)]
    struct ReportBody {
        venue_balances: String,
        partner_reported: bool,
    }
    let state = Arc::new(Mutex::new(ReportBody {
        venue_balances: r#"[{"assetId":"USDC","amount":"-200"},{"assetId":"BTC","amount":"-1"}]"#
            .to_owned(),
        partner_reported: false,
    }));
    let base = {
        let state = state.clone();
        serve(move |req| {
            let s = state.lock().unwrap().clone();
            let reporter = req.query("reporter").unwrap_or_default();
            let place = req.query("place").unwrap_or_default();
            let body = if reporter == "venue" {
                format!(
                    r#"{{"source":"report","reporter":"{reporter}","place":"{place}","asOf":"2026-01-01T00:00:00.000Z","balances":{}}}"#,
                    s.venue_balances
                )
            } else if s.partner_reported {
                format!(
                    r#"{{"source":"report","reporter":"{reporter}","place":"{place}","asOf":"2026-01-01T00:00:00.000Z","balances":[{{"assetId":"USDC","amount":"-500"}}]}}"#
                )
            } else {
                format!(
                    r#"{{"source":"report","reporter":"{reporter}","place":"{place}","reported":false}}"#
                )
            };
            (200, Vec::new(), body)
        })
    };
    let report = format!("{base}/report");
    let venue_only = reporting(&[("venue", &report)]);
    let both = reporting(&[("venue", &report), ("partner", &report)]);
    let run = |sources: &Http| {
        k.run_from(
            &body(
                r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-vb","operationId":"$OP"}"#,
                &[("$ID", &id), ("$OP", &k.next_op())],
            ),
            sources,
        )
        .unwrap()
    };

    // Proven 800 USDC venue break: FAIL with phase outside and failing evidence when partner is unset or not reported.
    for (sources, partner_as_of) in [(&venue_only, "unset"), (&both, "not_reported")] {
        let broken = run(sources);
        assert_match(
            &broken,
            r#"{"status":"FAIL","phase":{"status":"set","value":"outside"},"outsideSide":"snapshot","errorCode":{"status":"unset"},"compared":2}"#,
        );
        assert_equal(
            at(&broken, "assets"),
            r#"[{"assetId":"BTC","observed":"-1","expected":"-1","difference":"0","tolerance":"0"},
                {"assetId":"USDC","observed":"-1000","expected":"-200","difference":"-800","tolerance":"0"}]"#,
        );
        assert_eq!(st(&arr(&broken, "reports")[1], "asOf"), partner_as_of);
    }

    // Venue matches USDC (-1000) and omits BTC: FAIL with missing: outside even when partner is unset or not reported.
    state.lock().unwrap().venue_balances = r#"[{"assetId":"USDC","amount":"-1000"}]"#.to_owned();
    for (sources, partner_as_of) in [(&venue_only, "unset"), (&both, "not_reported")] {
        let omitted = run(sources);
        assert_match(
            &omitted,
            r#"{"status":"FAIL","phase":{"status":"set","value":"outside"},"outsideSide":"snapshot","errorCode":{"status":"unset"},"compared":1}"#,
        );
        assert_equal(
            at(&omitted, "assets"),
            r#"[{"assetId":"BTC","observed":"-1","expected":"unset","difference":"unset","tolerance":"0","missing":"outside"},
                {"assetId":"USDC","observed":"-1000","expected":"-1000","difference":"0","tolerance":"0"}]"#,
        );
        assert_eq!(st(&arr(&omitted, "reports")[1], "asOf"), partner_as_of);
    }

    // When venue matches both assets, an unset or not-reported partner still makes the run UNSET.
    state.lock().unwrap().venue_balances =
        r#"[{"assetId":"USDC","amount":"-1000"},{"assetId":"BTC","amount":"-1"}]"#.to_owned();
    let partner_unset = run(&venue_only);
    assert_match(
        &partner_unset,
        r#"{"status":"UNSET","outsideSide":"unset","errorCode":{"status":"unset"}}"#,
    );
    let partner_not_reported = run(&both);
    assert_match(
        &partner_not_reported,
        &format!(
            r#"{{"status":"UNSET","outsideSide":"unset","errorCode":{{"status":"set","value":"{NOT_REPORTED}"}}}}"#
        ),
    );
}

/// The open-items server's state: what it lists, its status, and every body and signature it was sent.
#[derive(Default)]
struct ItemsState {
    statement: String,
    listed: Vec<Listed>,
    status: u16,
    asked: Vec<Json>,
    bodies: Vec<String>,
    signed: Vec<String>,
    /// When set, every even-numbered read lists these less `dep-b-usdc`: an item that closes between a run's two reads.
    closing: Option<Vec<Listed>>,
}

fn items_server(
    state: &Arc<Mutex<ItemsState>>,
    rail: &'static str,
    user_id: &'static str,
    tx_prefix: &'static str,
) -> String {
    let state = state.clone();
    serve(move |req| {
        let mut s = state.lock().unwrap();
        match (req.method.as_str(), req.path.as_str()) {
            ("GET", "/statement") => ok(format!(
                r#"{{"source":"rail","rail":"{}","asOf":"2026-01-01T00:00:00.000Z","balances":{}}}"#,
                req.query("rail").unwrap_or_else(|| rail.to_owned()),
                s.statement
            )),
            ("POST", "/items") => {
                let ask = j(&req.body);
                s.asked.push(ask.clone());
                s.bodies.push(req.body.clone());
                s.signed
                    .push(req.header("x-test-signed").unwrap_or_default());
                let n = s.asked.len();
                if let Some(closing) = &s.closing
                    && n.is_multiple_of(2)
                {
                    s.listed = closing
                        .iter()
                        .filter(|i| i.id != "dep-b-usdc")
                        .cloned()
                        .collect();
                }
                if s.status != 200 {
                    return (
                        s.status,
                        Vec::new(),
                        r#"{"error":"pay.custody_open_items_unavailable"}"#.to_owned(),
                    );
                }
                ok(items_page(&s.listed, user_id, tx_prefix, &ask))
            }
            _ => (404, Vec::new(), "{}".to_owned()),
        }
    })
}

#[test]
fn takes_a_rails_named_open_items_out_of_its_difference_pass_names_every_item_a_residual_of_one_unit_or_an_unlisted_transfer_fails_an_unreadable_list_is_error()
 {
    let Some(k) = Kit::new() else { return };
    // Lead ruling 2026-10-30: the rail passes only when its difference is exactly the open items svc-pay lists, each named.
    let user = "abcdeaaa-8888-4888-8888-000000000003";
    k.fund(user, "USDT", "7", "recon-items", "recon-items-1");
    let defined = k
        .define(&body(
            r#"{"template":"outside_balance","accountSet":{"mode":"query","rail":"recon-items","assetId":"USDT"},
                "schedule":{"cadence":"daily","hour":0,"minute":0},"severity":"critical","tolerance":{"default":"1"},
                "reason":"$R","activate":true}"#,
            &[],
        ))
        .unwrap();
    let id = st(&defined, "id");
    let state = Arc::new(Mutex::new(ItemsState {
        status: 200,
        ..ItemsState::default()
    }));
    let set_statement = |amount: &str| {
        state.lock().unwrap().statement = format!(r#"[{{"assetId":"USDT","amount":"{amount}"}}]"#);
    };
    let base = items_server(&state, "recon-items", user, "0xtest");
    let statement = format!("{base}/statement");
    let items = format!("{base}/items");
    let sources = http(
        None,
        &[("recon-items", &statement)],
        Some(&[("recon-items", &items)]),
    );
    let run = || {
        k.run_from(
            &body(
                r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-items","operationId":"$OP"}"#,
                &[("$ID", &id), ("$OP", &k.next_op())],
            ),
            &sources,
        )
        .unwrap()
    };
    // Custody shows 10, the ledger 7: two held deposits (2 + 2) and one credited deposit the chain took back uncovered
    // (-1) explain it exactly. PASS, with every item named by id and amount on the run.
    set_statement("-10");
    state.lock().unwrap().listed = vec![
        held("dep-held-1", "USDT", "2"),
        held("dep-held-2", "USDT", "2"),
        unfunded("dep-unfunded-1", "USDT", "-1"),
    ];
    let pass = run();
    assert_eq!(st(&pass, "status"), "PASS");
    assert_equal(
        at(&pass, "assets"),
        r#"[{"assetId":"USDT","observed":"-7","expected":"-10","difference":"3","tolerance":"1","reconcilingItems":"3","residual":"0"}]"#,
    );
    assert_equal(
        at(&pass, "reconcilingItems"),
        r#"[{"source":"svc-pay","id":"dep-held-1","kind":"held","assetId":"USDT","amount":"2"},
            {"source":"svc-pay","id":"dep-held-2","kind":"held","assetId":"USDT","amount":"2"},
            {"source":"svc-pay","id":"dep-unfunded-1","kind":"reversal_unfunded","assetId":"USDT","amount":"-1"}]"#,
    );
    {
        // Read twice, before the ledger snapshot and after the statement, each body signed as sent.
        let s = state.lock().unwrap();
        assert_equal(
            &Json::Array(s.asked.clone()),
            r#"[{"rail":"recon-items","offset":0,"limit":200},{"rail":"recon-items","offset":0,"limit":200}]"#,
        );
        let stringified: Vec<String> = s.asked.iter().map(Json::compact).collect();
        assert_eq!(s.signed, stringified);
        assert_eq!(s.bodies, stringified);
    }
    // The stored run reads back the same items.
    let stored = k
        .list_runs(&body(r#"{"controlId":"$ID"}"#, &[("$ID", &id)]))
        .unwrap();
    let back = arr(&stored, "runs")
        .iter()
        .find(|r| st(r, "id") == st(&pass, "id"))
        .unwrap();
    assert_eq!(
        canon(at(back, "reconcilingItems")),
        canon(at(&pass, "reconcilingItems"))
    );

    // One hundredth over the items: FAIL naming the residual, though the tolerance is 1.
    set_statement("-10.01");
    let cent = run();
    assert_eq!(st(&cent, "status"), "FAIL");
    assert_match(
        &arr(&cent, "assets")[0],
        r#"{"difference":"3.01","reconcilingItems":"3","residual":"0.01"}"#,
    );

    // A transfer custody received that no item lists (2 more on the rail): FAIL, the residual is that transfer.
    set_statement("-12");
    let unlisted = run();
    assert_eq!(st(&unlisted, "status"), "FAIL");
    assert_match(
        &arr(&unlisted, "assets")[0],
        r#"{"difference":"5","reconcilingItems":"3","residual":"2"}"#,
    );
    assert_eq!(arr(&unlisted, "reconcilingItems").len(), 3);

    // No items at all and no difference: PASS with an empty, named list, not the old path.
    set_statement("-7");
    state.lock().unwrap().listed = Vec::new();
    let none = run();
    assert_eq!(st(&none, "status"), "PASS");
    assert!(arr(&none, "reconcilingItems").is_empty());
    assert_match(
        &arr(&none, "assets")[0],
        r#"{"reconcilingItems":"0","residual":"0"}"#,
    );

    // svc-pay cannot answer: ERROR at items, never PASS on the statement alone.
    state.lock().unwrap().status = 503;
    let down = run();
    assert_match(
        &down,
        &format!(
            r#"{{"status":"ERROR","phase":{{"status":"set","value":"items"}},"errorCode":{{"status":"set","value":"{SOURCE_UNAVAILABLE}"}}}}"#
        ),
    );
    assert!(down.get("reconcilingItems").is_none());
}

#[test]
fn judges_a_rail_asset_only_the_items_explain_fails_ahead_of_an_unset_asset_leaves_out_an_item_seen_after_the_statement_catches_an_item_that_moves_and_reads_a_scheduled_run_now()
 {
    let Some(k) = Kit::new() else { return };
    let user = "abcdeaaa-8888-4888-8888-000000000004";
    k.fund(user, "USDT", "7", "recon-items-b", "recon-items-b-1");
    // The ledger also holds BTC on the rail. Giving BTC a matching statement figure keeps the USDT residual and
    // no-tolerance cases driven solely by USDT's residual, while a separate run below omits BTC to test `missing: outside`.
    k.fund(user, "BTC", "1", "recon-items-b", "recon-items-b-2");
    let defined = k
        .define(&body(
            r#"{"template":"outside_balance","accountSet":{"mode":"query","rail":"recon-items-b"},
                "schedule":{"cadence":"daily","hour":0,"minute":0},"severity":"critical","tolerance":{"default":"1"},
                "margin":"0","reason":"$R","activate":true}"#,
            &[],
        ))
        .unwrap();
    let id = st(&defined, "id");
    // USDC: custody holds 4 the ledger never booked (a held first deposit posts nothing, so the ledger has no USDC account).
    let with_btc = r#"[{"assetId":"USDT","amount":"-10"},{"assetId":"USDC","amount":"-4"},{"assetId":"BTC","amount":"-1"}]"#;
    let without_btc = r#"[{"assetId":"USDT","amount":"-10"},{"assetId":"USDC","amount":"-4"}]"#;
    let state = Arc::new(Mutex::new(ItemsState {
        status: 200,
        statement: with_btc.to_owned(),
        ..ItemsState::default()
    }));
    let base = items_server(&state, "recon-items-b", user, "0xb");
    let statement = format!("{base}/statement");
    let items = format!("{base}/items");
    let sources = http(
        None,
        &[("recon-items-b", &statement)],
        Some(&[("recon-items-b", &items)]),
    );
    let run = |extra: &str| {
        k.run_from(
            &body(
                &format!(
                    r#"{{"controlId":"$ID","reason":"$R","approvalId":"appr-items-b","operationId":"$OP"{extra}}}"#
                ),
                &[("$ID", &id), ("$OP", &k.next_op())],
            ),
            &sources,
        )
        .unwrap()
    };
    let asked = || state.lock().unwrap().asked.len();
    let set_listed = |l: Vec<Listed>| state.lock().unwrap().listed = l;
    let listed = || state.lock().unwrap().listed.clone();

    // USDT is one unit over its items (a residual of 1 within a tolerance of 1 still FAILs); BTC and USDC have residual 0;
    // ETH is named only by an open item (so it stays unset). FAIL: a known residual is never hidden behind an unset asset.
    set_listed(vec![
        held("dep-b-usdt", "USDT", "2"),
        held("dep-b-usdc", "USDC", "4"),
        held("dep-b-eth", "ETH", "1"),
    ]);
    let broken = run("");
    assert_eq!(st(&broken, "status"), "FAIL");
    assert_equal(
        at(&broken, "assets"),
        r#"[{"assetId":"BTC","observed":"-1","expected":"-1","difference":"0","tolerance":"1","reconcilingItems":"0","residual":"0"},
            {"assetId":"ETH","observed":"0","expected":"unset","difference":"unset","tolerance":"1","reconcilingItems":"1"},
            {"assetId":"USDC","observed":"0","expected":"-4","difference":"4","tolerance":"1","reconcilingItems":"4","residual":"0"},
            {"assetId":"USDT","observed":"-7","expected":"-10","difference":"3","tolerance":"1","reconcilingItems":"2","residual":"1"}]"#,
    );

    // With USDT explained too, only the unset ETH item row is left: UNSET, not PASS.
    let mut more = listed();
    more.push(held("dep-b-usdt-2", "USDT", "1"));
    set_listed(more);
    let unset = run("");
    assert_eq!(st(&unset, "status"), "UNSET");
    assert_match(asset(&unset, "USDT"), r#"{"residual":"0"}"#);

    // Without the item-only ETH row, omitting BTC from the reported statement FAILs by name (`missing: outside`), not UNSET or PASS.
    set_listed(vec![
        held("dep-b-usdt", "USDT", "2"),
        held("dep-b-usdc", "USDC", "4"),
        held("dep-b-usdt-2", "USDT", "1"),
    ]);
    state.lock().unwrap().statement = without_btc.to_owned();
    let missing_btc = run("");
    assert_eq!(st(&missing_btc, "status"), "FAIL");
    assert_match(asset(&missing_btc, "BTC"), r#"{"missing":"outside"}"#);
    assert_match(asset(&missing_btc, "USDT"), r#"{"residual":"0"}"#);
    state.lock().unwrap().statement = with_btc.to_owned();

    // svc-pay lists what is open now: a run at a past instant cannot take items out. UNSET with its code, nothing asked.
    let before = asked();
    let past = run(&format!(
        r#","asOf":"{}","margin":"0""#,
        Instant(system_ms() - 60_000).iso()
    ));
    assert_match(
        &past,
        &format!(
            r#"{{"status":"UNSET","phase":{{"status":"set","value":"items"}},"errorCode":{{"status":"set","value":"{ITEMS_NOW_ONLY}"}}}}"#
        ),
    );
    assert!(past.get("reconcilingItems").is_none());
    assert_eq!(asked(), before);

    // Each run reads the items twice: before the ledger snapshot and after the statement.
    let reads = asked();
    run("");
    assert_eq!(asked() - reads, 2);

    // An item svc-pay saw after the statement's as-of is in neither side: left out, the run still judged and PASSes.
    let mut with_late = listed();
    with_late.push(Listed {
        seen: Some("2026-01-01T00:00:00.001Z".to_owned()),
        ..held("dep-b-late", "USDT", "9")
    });
    set_listed(with_late);
    let late = run("");
    assert_eq!(st(&late, "status"), "PASS");
    let ids: Vec<String> = arr(&late, "reconcilingItems")
        .iter()
        .map(|i| st(i, "id"))
        .collect();
    assert_eq!(ids, ["dep-b-usdt", "dep-b-usdc", "dep-b-usdt-2"]);
    assert_match(
        asset(&late, "USDT"),
        r#"{"reconcilingItems":"3","residual":"0"}"#,
    );
    set_listed(
        listed()
            .into_iter()
            .filter(|i| i.id != "dep-b-late")
            .collect(),
    );

    // An item that closes between the two reads (released and credited while the ledger was read): ERROR, run it again.
    let closing = listed();
    state.lock().unwrap().closing = Some(closing.clone());
    let moved = run("");
    assert_match(
        &moved,
        &format!(
            r#"{{"status":"ERROR","phase":{{"status":"set","value":"items"}},"errorCode":{{"status":"set","value":"{ITEMS_MOVED}"}}}}"#
        ),
    );
    assert!(moved.get("reconcilingItems").is_none());
    state.lock().unwrap().closing = None;
    set_listed(closing.clone());

    // A scheduled run on this rail reads the tick's instant, not a past one, so it is judged and PASSes.
    k.run_due(&sources);
    let scheduled: (String, String, i64, i64) = {
        let r = k
            .sql()
            .query_one(
                "SELECT status, error_code, floor(extract(epoch FROM read_at) * 1000)::int8,
                        floor(extract(epoch FROM as_of) * 1000)::int8
                   FROM reconciliation_control_runs
                  WHERE control_id = $1::text::uuid AND operation_id LIKE 'schedule:%' ORDER BY period_start DESC LIMIT 1",
                &[&id],
            )
            .unwrap();
        (r.get(0), r.get(1), r.get(2), r.get(3))
    };
    assert_eq!((scheduled.0.as_str(), scheduled.1.as_str()), ("PASS", ""));
    assert!(scheduled.2 >= scheduled.3);

    // A residual still FAILs when an asset only the items name has no tolerance: the tolerance plays no part with items.
    k.sql()
        .execute(
            "UPDATE reconciliation_controls SET tolerance = '{\"byAsset\":{\"USDT\":\"0\",\"BTC\":\"0\"}}'::jsonb WHERE id = $1::text::uuid",
            &[&id],
        )
        .unwrap();
    set_listed(
        closing
            .into_iter()
            .filter(|i| i.id != "dep-b-usdt-2")
            .collect(),
    );
    let no_tolerance = run("");
    assert_eq!(st(&no_tolerance, "status"), "FAIL");
    // USDC has no tolerance, so its evidence keeps no difference (as on every path), and the USDT break still FAILs.
    assert_match(
        asset(&no_tolerance, "USDC"),
        r#"{"tolerance":"unset","difference":"unset"}"#,
    );
    assert_match(asset(&no_tolerance, "USDT"), r#"{"residual":"1"}"#);
}

#[test]
fn leaves_a_past_run_on_a_rail_with_no_open_items_url_as_it_was_the_statement_is_judged_never_unset_for_items()
 {
    let Some(k) = Kit::new() else { return };
    k.fund(
        "abcdeaaa-8888-4888-8888-000000000005",
        "USDT",
        "7",
        "recon-noitems",
        "recon-noitems-1",
    );
    let defined = k
        .define(&body(
            r#"{"template":"outside_balance","accountSet":{"mode":"query","rail":"recon-noitems","assetId":"USDT"},
                "schedule":{"cadence":"daily","hour":0,"minute":0},"severity":"critical","tolerance":{"default":"0"},
                "reason":"$R","activate":true}"#,
            &[],
        ))
        .unwrap();
    let base = serve(|req| {
        ok(format!(
            r#"{{"source":"rail","rail":"recon-noitems","asOf":"{}","balances":[{{"assetId":"USDT","amount":"-9"}}]}}"#,
            req.query("asOf").unwrap_or_default()
        ))
    });
    // The past instant must come after the deposit, so the ledger side is 7.
    pause(500);
    // Items are wired for another rail only.
    let statement = format!("{base}/statement");
    let items = format!("{base}/items");
    let sources = http(
        None,
        &[("recon-noitems", &statement)],
        Some(&[("recon-items-b", &items)]),
    );
    let past = k
        .run_from(
            &body(
                r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-noitems","operationId":"$OP","asOf":"$AT","margin":"0"}"#,
                &[
                    ("$ID", &st(&defined, "id")),
                    ("$OP", &k.next_op()),
                    ("$AT", &Instant(system_ms() - 200).iso()),
                ],
            ),
            &sources,
        )
        .unwrap();
    assert_eq!(st(&past, "status"), "FAIL");
    assert!(!subset(
        &j(&format!(r#"{{"value":"{ITEMS_NOW_ONLY}"}}"#)),
        at(&past, "errorCode")
    ));
    assert!(past.get("reconcilingItems").is_none());
}

#[test]
fn refuses_an_operator_run_in_the_scheduled_operation_id_space() {
    let Some(k) = Kit::new() else { return };
    let refused = k
        .run(&body(
            r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-reserved","operationId":"schedule:11111111-1111-4111-8111-111111111111:2026-10-24T00:00:00.000Z"}"#,
            &[("$ID", REPLAY)],
        ))
        .unwrap_err();
    assert_eq!(code(&refused), "ledger.idempotency_conflict");
}

#[test]
fn reads_the_outside_snapshot_over_http_matching_is_pass_an_unreadable_source_is_error_and_every_evaluation_stays_listed_after_retire()
 {
    let Some(k) = Kit::new() else { return };
    let owner = "abcdefab-7777-4777-8777-";
    k.insert_account(&format!("{owner}000000000001"));
    let defined = k
        .define(&body(
            r#"{"template":"outside_balance","accountSet":{"mode":"query","assetId":"USDT","ownerIdPrefix":"$O"},
                "schedule":{"cadence":"daily","hour":0,"minute":0},"severity":"warning","tolerance":{"default":"0"},
                "reason":"$R","activate":true}"#,
            &[("$O", owner)],
        ))
        .unwrap();
    let id = st(&defined, "id");
    let asked = Arc::new(Mutex::new(Vec::<String>::new()));
    let base = {
        let asked = asked.clone();
        serve(move |req| {
            match req.path.as_str() {
            "/snapshot" => {
                asked
                    .lock()
                    .unwrap()
                    .push(req.query("asOf").unwrap_or_else(|| "undefined".to_owned()));
                ok(r#"{"source":"rail","asOf":"2026-01-01T00:00:00.000Z","balances":[{"assetId":"USDT","amount":"0"}]}"#.to_owned())
            }
            "/broken" => ok(r#"{"source":"rail","balances":"no"}"#.to_owned()),
            "/future" => ok(r#"{"source":"rail","asOf":"2999-01-01T00:00:00.000Z","balances":[{"assetId":"USDT","amount":"0"}]}"#.to_owned()),
            "/moved" => (
                302,
                vec![("location".to_owned(), "/snapshot".to_owned())],
                String::new(),
            ),
            _ => (404, Vec::new(), r#"{"message":"Route not found"}"#.to_owned()),
        }
        })
    };
    let run = |sources: &Http| {
        k.run_from(
            &body(
                r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-outside","operationId":"$OP"}"#,
                &[("$ID", &id), ("$OP", &k.next_op())],
            ),
            sources,
        )
        .unwrap()
    };
    let pass = run(&http(Some(&format!("{base}/snapshot")), &[], None));
    assert_match(
        &pass,
        r#"{"status":"PASS","outsideSide":"snapshot","sources":{"outside":{"asOf":"2026-01-01T00:00:00.000Z"}}}"#,
    );
    assert_eq!(*asked.lock().unwrap(), [st(&pass, "readAt")]);

    // Not a snapshot, dated after the instant asked for, a redirect, a 404, and a closed port: each is ERROR with the
    // typed code, never PASS.
    let unreadable = [
        format!("{base}/broken"),
        format!("{base}/future"),
        format!("{base}/moved"),
        format!("{base}/missing"),
        "http://127.0.0.1:9/closed".to_owned(),
    ];
    let errors: Vec<Json> = unreadable
        .iter()
        .map(|url| run(&http(Some(url), &[], None)))
        .collect();
    for (url, error) in unreadable.iter().zip(&errors) {
        assert!(
            subset(
                &j(&format!(
                    r#"{{"status":"ERROR","phase":{{"status":"set","value":"outside"}},"errorCode":{{"status":"set","value":"{SOURCE_UNAVAILABLE}"}},"outsideSide":"unavailable","assets":[]}}"#
                )),
                error
            ),
            "{url}: {}",
            error.compact()
        );
    }
    // The snapshot was asked once: the redirect was never followed.
    assert_eq!(asked.lock().unwrap().len(), 1);
    // No URL: the outside side is unset, as before.
    assert_eq!(st(&run(&http(None, &[], None)), "status"), "UNSET");

    k.update(&body(
        r#"{"controlId":"$ID","reason":"$R","lifecycle":"retire","approvalId":"appr-retire","operationId":"$OP"}"#,
        &[("$ID", &id), ("$OP", &k.next_op())],
    ))
    .unwrap();
    let listed = k
        .list_runs(&body(r#"{"controlId":"$ID"}"#, &[("$ID", &id)]))
        .unwrap();
    assert_eq!(at(&listed, "total"), &Json::int(7));
    // Newest first by when each run started: the unset run was the last one.
    let statuses: Vec<String> = arr(&listed, "runs")
        .iter()
        .map(|r| st(r, "status"))
        .collect();
    assert_eq!(
        statuses,
        ["UNSET", "ERROR", "ERROR", "ERROR", "ERROR", "ERROR", "PASS"]
    );
    let mut ids: Vec<String> = arr(&listed, "runs").iter().map(|r| st(r, "id")).collect();
    for wanted in std::iter::once(&pass).chain(&errors) {
        assert!(ids.contains(&st(wanted, "id")));
    }
    ids.sort();
    ids.dedup();
    assert_eq!(ids.len(), 7);
    let two = k
        .list_runs(&body(r#"{"controlId":"$ID","limit":2}"#, &[("$ID", &id)]))
        .unwrap();
    assert_eq!(at(&two, "total"), &Json::int(7));
    assert_eq!(
        canon(at(&two, "runs")),
        canon(&Json::Array(arr(&listed, "runs")[..2].to_vec()))
    );
    let missing = k
        .list_runs(&j(
            r#"{"controlId":"00000000-0000-4000-8000-00000000abcd"}"#,
        ))
        .unwrap_err();
    assert_eq!(code(&missing), CONTROL_NOT_FOUND);
}

/// A whole-book source with balances but no as-of.
struct NoAsOf;

impl Sources for NoAsOf {
    fn outside_balance(&self, _: i64) -> SnapshotRead {
        SnapshotRead::Snapshot {
            as_of: None,
            balances: pairs(&[("USDT", "0")]),
        }
    }
    fn rail_statement(&self, _: i64, _: &str) -> SnapshotRead {
        SnapshotRead::Unset
    }
    fn parity(&self, _: i64) -> SnapshotRead {
        SnapshotRead::Unset
    }
}

#[test]
fn keeps_an_outside_snapshot_with_no_as_of_unset_rather_than_the_ledger_time() {
    let Some(k) = Kit::new() else { return };
    // Earlier TypeScript cases leave USDT accounts in the book; one stands for them, so the set is not empty.
    k.insert_account("abcdeaaa-0000-4000-8000-000000000001");
    let defined = k
        .define(&body(
            r#"{"template":"outside_balance","accountSet":{"mode":"query","assetId":"USDT"},
                "schedule":{"cadence":"daily","hour":0,"minute":0},"severity":"info","tolerance":{"default":"0"},
                "reason":"$R","activate":true}"#,
            &[],
        ))
        .unwrap();
    let run = k
        .run_from(
            &body(
                r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-noasof","operationId":"$OP"}"#,
                &[("$ID", &st(&defined, "id")), ("$OP", &k.next_op())],
            ),
            &NoAsOf,
        )
        .unwrap();
    assert_equal(at(&run, "sources.outside"), r#"{"asOf":"unset"}"#);
}

#[test]
fn keeps_running_later_controls_when_one_scheduled_control_throws() {
    let Some(k) = Kit::new() else { return };
    let define = |margin: &str| {
        let defined = k
            .define(&body(
                r#"{"template":"threshold","accountSet":{"mode":"query","assetId":"USDT"},
                    "schedule":{"cadence":"hourly","minute":0},"severity":"info","tolerance":{"default":"0"},
                    "threshold":{"bound":"max","byAsset":{"USDT":"1000"}},"margin":"$M","reason":"$R","activate":true}"#,
                &[("$M", margin)],
            ))
            .unwrap();
        st(&defined, "id")
    };
    let broken = define("99999999");
    let healthy = define("0");
    let failed = controls::run_due(&k.store, &Unset).unwrap();
    // The broken control is the one that threw, by its margin.
    assert!(
        failed
            .iter()
            .all(|f| f.control_id == broken && f.message == MARGIN_UNSET),
        "{failed:?}"
    );
    let runs: Vec<String> = k
        .sql()
        .query(
            "SELECT control_id::text FROM reconciliation_control_runs WHERE control_id = ANY($1::text[]::uuid[])",
            &[&vec![broken.clone(), healthy.clone()]],
        )
        .unwrap()
        .iter()
        .map(|r| r.get(0))
        .collect();
    assert!(runs.contains(&healthy));
}

#[test]
fn reaches_define_and_run_on_the_operator_port() {
    let Some(k) = Kit::new() else { return };
    // Earlier TypeScript cases leave USDT accounts in the book, each at 0; one stands for them, so a min-0 bound PASSes.
    k.insert_account("abcdeaaa-0000-4000-8000-000000000001");
    let d = door(&k, Arc::new(Unset));
    let treasury = || Some(bearer(&["admin:treasury"], true));
    let send =
        |path: &str, auth: Option<String>, payload: &str| call(&d, "POST", path, auth, payload);
    let (status, refused) = send(
        "/operator/reconciliation/controls",
        treasury(),
        &body(
            r#"{"template":"threshold","accountSet":{"mode":"query","assetId":"USDT"},"reason":"$R","activate":true}"#,
            &[],
        )
        .compact(),
    );
    assert_eq!(status, 412);
    assert_eq!(door_code(&refused), Some(POLICY_UNSET));
    let (status, defined) = send(
        "/operator/reconciliation/controls",
        treasury(),
        &body(
            r#"{"template":"threshold","accountSet":{"mode":"query","assetId":"USDT"},
                "schedule":{"cadence":"daily","hour":1,"minute":0},"severity":"info","tolerance":{"default":"0"},
                "threshold":{"bound":"min","byAsset":{"USDT":"0"}},"reason":"$R","activate":true}"#,
            &[],
        )
        .compact(),
    );
    assert_eq!(status, 200);
    let control_id = st(&defined, "id");
    let (status, run) = send(
        "/operator/reconciliation/controls/run",
        treasury(),
        &body(
            r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-http","operationId":"$OP"}"#,
            &[("$ID", &control_id), ("$OP", &k.next_op())],
        )
        .compact(),
    );
    assert_eq!(status, 200);
    assert_match(
        &run,
        &format!(r#"{{"controlId":"{control_id}","status":"PASS"}}"#),
    );
    let runs_body = format!(r#"{{"controlId":"{control_id}"}}"#);
    let (status, runs) = send(
        "/operator/reconciliation/controls/runs",
        treasury(),
        &runs_body,
    );
    assert_eq!(status, 200);
    assert_match(
        &runs,
        &format!(
            r#"{{"controlId":"{control_id}","total":1,"runs":[{{"id":"{}","status":"PASS"}}]}}"#,
            st(&run, "id")
        ),
    );
    let (status, _) = send(
        "/operator/reconciliation/controls/runs",
        Some(bearer(&["admin:compliance"], false)),
        &runs_body,
    );
    assert_eq!(status, 200);
    let (status, _) = send(
        "/operator/reconciliation/controls/runs",
        treasury(),
        r#"{"controlId":"x"}"#,
    );
    assert_eq!(status, 400);
    let (status, _) = call(&d, "GET", "/operator/reconciliation/controls", None, "");
    assert_eq!(status, 401);
    let (status, _) = send("/operator/reconciliation/controls/runs", None, &runs_body);
    assert_eq!(status, 401);
}

#[test]
fn runs_on_the_operator_port_with_the_outside_source_it_was_given_unreadable_is_error() {
    let Some(k) = Kit::new() else { return };
    // Earlier TypeScript cases leave USDT accounts in the book; one stands for them, so the set is not empty.
    k.insert_account("abcdeaaa-0000-4000-8000-000000000001");
    let d = door(
        &k,
        Arc::new(http(Some("http://127.0.0.1:9/closed"), &[], None)),
    );
    let defined = k
        .define(&body(
            r#"{"template":"outside_balance","accountSet":{"mode":"query","assetId":"USDT"},
                "schedule":{"cadence":"daily","hour":0,"minute":0},"severity":"info","tolerance":{"default":"0"},
                "reason":"$R","activate":true}"#,
            &[],
        ))
        .unwrap();
    let (status, run) = call(
        &d,
        "POST",
        "/operator/reconciliation/controls/run",
        Some(bearer(&["admin:treasury"], true)),
        &body(
            r#"{"controlId":"$ID","reason":"$R","approvalId":"appr-http-outside","operationId":"$OP"}"#,
            &[("$ID", &st(&defined, "id")), ("$OP", &k.next_op())],
        )
        .compact(),
    );
    assert_eq!(status, 200);
    assert_match(
        &run,
        &format!(
            r#"{{"status":"ERROR","errorCode":{{"status":"set","value":"{SOURCE_UNAVAILABLE}"}}}}"#
        ),
    );
}

#[test]
fn concurrent_scheduled_run_due_across_replicas_adopts_the_existing_run_without_reporting_failure()
{
    let Some(k) = Kit::new() else { return };
    let defined = k
        .define(&body(
            r#"{"template":"outside_balance","accountSet":{"mode":"query","rail":"race-rail","assetId":"USDT"},
                "schedule":{"cadence":"hourly","minute":0},"severity":"info","tolerance":{"default":"0"},
                "margin":"0","reason":"$R","activate":true}"#,
            &[],
        ))
        .unwrap();
    let control_id = st(&defined, "id");

    struct ReplicaWins {
        store: Store,
        raced: std::sync::atomic::AtomicBool,
    }
    impl Sources for ReplicaWins {
        fn outside_balance(&self, _: i64) -> SnapshotRead {
            SnapshotRead::Unset
        }
        fn rail_statement(&self, _: i64, _: &str) -> SnapshotRead {
            SnapshotRead::Unset
        }
        fn parity(&self, _: i64) -> SnapshotRead {
            SnapshotRead::Unset
        }
        fn has_open_items(&self, _: &str) -> bool {
            if !self.raced.swap(true, Ordering::SeqCst) {
                let peer_failed = controls::run_due(&self.store, &Unset).unwrap();
                assert!(peer_failed.is_empty(), "{peer_failed:?}");
            }
            false
        }
    }

    let racing = ReplicaWins {
        store: k.db.store(),
        raced: std::sync::atomic::AtomicBool::new(false),
    };
    let failed = controls::run_due(&k.store, &racing).unwrap();
    assert!(failed.is_empty(), "{failed:?}");
    assert_eq!(k.run_count(&control_id), 2);
    racing.store.end();
}
