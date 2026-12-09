//! The price-trigger keeper (`order/keeper.rs`, `order/trigger.rs`), carried from
//! `services/svc-dex/src/order/trigger-order.test.ts` (D-limit-dca-02, VLT-5): every case that runs the keeper tick, the
//! reconcile of a stored hash, the uncertain send (`unknown`, a blank `sent` hash, a throw after the hash is noted) that
//! must never open a second round, the attempt log, and the idempotent create. Orders are signed by a REAL wallet over
//! the order domain (tests/wallet, a fixed key), so `createTrigger` stores them as it would in production; the fill and
//! price ports are scripts with the TypeScript's `ScriptFill`/`ScriptPrice` switches.
//!
//! Not carried, because the Rust port has no such path: `a thrown prepare leaves the take reserved until the fill is
//! terminal` (the Rust `PricePort::read` returns a `PriceRead` and cannot throw). Carried with one change: `does not
//! start a second tick while one is sending` — the Rust tick holds the book's lock, so a second tick waits for the first
//! instead of answering `started: false`; what it protects (no second send while one is in flight) is asserted.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::Duration;

use sha2::{Digest, Sha256};
use svc_dex::inputs::{TriggerOrder, trigger_order};
use svc_dex::json::{self, Json};
use svc_dex::money::parse_amount;
use svc_dex::order::book::{ATTEMPT_TAIL, Book, pool_key};
use svc_dex::order::keeper::{self, Tick, run_tick};
use svc_dex::order::settings::{Domain, Settings};
use svc_dex::order::trigger::{
    self, Deps, FillPort, FillQuote, FillSend, PricePort, PriceRead, QuoteInput, Receipt,
    SendInput, Unwired,
};
use svc_dex::time::{Instant, v8_date_parse};

use crate::wallet::{address_of, sign_typed};

const USER: &str = "11111111-1111-4111-8111-111111111111";
const OTHER: &str = "33333333-3333-4333-8333-333333333333";
const STRANGER: &str = "44444444-4444-4444-8444-444444444444";
const NOW: &str = "2026-10-23T00:00:00.000Z";
const KEY: &str = "0x1111111111111111111111111111111111111111111111111111111111111111";
const TOKEN_IN: &str = "0x2222222222222222222222222222222222222222";
const TOKEN_OUT: &str = "0x3333333333333333333333333333333333333333";
const CONTRACT: &str = "0x0000000000000000000000000000000000000001";

fn ms(iso: &str) -> i64 {
    v8_date_parse(iso).unwrap()
}

fn now() -> Instant {
    Instant(ms(NOW))
}

fn amt(s: &str) -> i128 {
    parse_amount(s).unwrap().scaled()
}

fn maker() -> String {
    address_of(KEY)
}

fn pair() -> String {
    pool_key(TOKEN_IN, TOKEN_OUT)
}

fn key(hash: &str, round: i64) -> String {
    format!("dex.order.fill:{hash}:{round}")
}

fn settings() -> Settings {
    Settings {
        min_size: Some(amt("1")),
        restricted_tokens: Some(Vec::new()),
        warn_tokens: Some(Vec::new()),
        slippage_bps: Some(50),
        oracle_max_age_ms: Some(2_000),
        order_domain: Some(Domain {
            name: "INTAFACED TEST Order".to_owned(),
            version: "1".to_owned(),
            chain_id: 84_532,
            verifying_contract: CONTRACT.to_owned(),
        }),
    }
}

// ── orders ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/// `typed(over).typedOrder`: the default sell-above order with `over` replacing fields.
fn typed_order(over: &[(&str, &str)]) -> Vec<(String, String)> {
    let mut f: Vec<(String, String)> = [
        ("variant", "sell_above"),
        ("maker", maker().as_str()),
        ("tokenIn", TOKEN_IN),
        ("tokenOut", TOKEN_OUT),
        ("amountIn", "100"),
        ("triggerPrice", "105"),
        ("minOut", "10"),
        ("expiry", "2026-10-24T00:00:00.000Z"),
    ]
    .iter()
    .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
    .collect();
    for (k, v) in over {
        match f.iter_mut().find(|(fk, _)| fk == k) {
            Some(e) => e.1 = (*v).to_owned(),
            None => f.push(((*k).to_owned(), (*v).to_owned())),
        }
    }
    f
}

fn field<'a>(f: &'a [(String, String)], k: &str) -> &'a str {
    &f.iter().find(|(fk, _)| fk == k).unwrap().1
}

fn order_input(f: &[(String, String)], signature: &str) -> TriggerOrder {
    let typed = Json::Object(
        f.iter()
            .map(|(k, v)| (k.clone(), Json::str(v.clone())))
            .collect(),
    );
    let body = Json::obj([("typedOrder", typed), ("signature", Json::str(signature))]);
    trigger_order(Some(&body)).unwrap()
}

/// `typed(over)`: the order with a dummy signature.
fn typed(over: &[(&str, &str)]) -> TriggerOrder {
    order_input(&typed_order(over), &format!("0x{}", "ab".repeat(65)))
}

/// `placed(over)`: the order signed by the maker's wallet over the order domain (`PRICE_ORDER_TYPES`).
fn placed(over: &[(&str, &str)]) -> TriggerOrder {
    let f = typed_order(over);
    let pair = |n: &str, t: &str| Json::obj([("name", Json::str(n)), ("type", Json::str(t))]);
    let slippage = f
        .iter()
        .find(|(k, _)| k == "slippageBps")
        .map_or("50".to_owned(), |(_, v)| v.clone());
    let typed_data = Json::obj([
        (
            "types",
            Json::obj([
                (
                    "EIP712Domain",
                    Json::Array(vec![
                        pair("name", "string"),
                        pair("version", "string"),
                        pair("chainId", "uint256"),
                        pair("verifyingContract", "address"),
                    ]),
                ),
                (
                    "PriceOrder",
                    Json::Array(vec![
                        pair("variant", "string"),
                        pair("maker", "address"),
                        pair("tokenIn", "address"),
                        pair("tokenOut", "address"),
                        pair("amountIn", "uint256"),
                        pair("triggerPrice", "uint256"),
                        pair("minOut", "uint256"),
                        pair("expiry", "uint256"),
                        pair("slippageBps", "uint256"),
                    ]),
                ),
            ]),
        ),
        ("primaryType", Json::str("PriceOrder")),
        (
            "domain",
            Json::obj([
                ("name", Json::str("INTAFACED TEST Order")),
                ("version", Json::str("1")),
                ("chainId", Json::int(84_532)),
                ("verifyingContract", Json::str(CONTRACT)),
            ]),
        ),
        (
            "message",
            Json::obj([
                ("variant", Json::str(field(&f, "variant"))),
                ("maker", Json::str(field(&f, "maker"))),
                ("tokenIn", Json::str(field(&f, "tokenIn"))),
                ("tokenOut", Json::str(field(&f, "tokenOut"))),
                (
                    "amountIn",
                    Json::str(amt(field(&f, "amountIn")).to_string()),
                ),
                (
                    "triggerPrice",
                    Json::str(amt(field(&f, "triggerPrice")).to_string()),
                ),
                ("minOut", Json::str(amt(field(&f, "minOut")).to_string())),
                ("expiry", Json::str(ms(field(&f, "expiry")).to_string())),
                ("slippageBps", Json::str(slippage)),
            ]),
        ),
    ]);
    order_input(&f, &sign_typed(KEY, &typed_data))
}

// ── the scripted ports ──────────────────────────────────────────────────────────────────────────────────────────────

/// `ScriptPrice`: a fixed reading, 104 by default.
struct ScriptPrice(Mutex<PriceRead>);

impl ScriptPrice {
    fn new() -> Arc<ScriptPrice> {
        Arc::new(ScriptPrice(Mutex::new(ok_price("104", NOW))))
    }
    fn set(&self, r: PriceRead) {
        *self.0.lock().unwrap() = r;
    }
}

fn ok_price(px: &str, observed_at: &str) -> PriceRead {
    PriceRead::Ok {
        price: amt(px),
        observed_at: observed_at.to_owned(),
    }
}

struct PriceHandle(Arc<ScriptPrice>);

impl PricePort for PriceHandle {
    fn read(&self, _: &str, _: &str, _: Instant) -> PriceRead {
        self.0.0.lock().unwrap().clone()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Sent {
    key: String,
    maker: String,
    take: i128,
    min_out: i128,
}

/// `ScriptFill`'s state and switches.
#[derive(Default)]
struct FillState {
    sent: Vec<Sent>,
    keys: Vec<String>,
    send_calls: usize,
    liquidity: Option<i128>,
    /// Pool free size that a pending send does not reduce. Only `reserved` keeps a second order off it.
    sticky_pool: Option<i128>,
    crash_next: bool,
    throw_next: bool,
    /// Throw before `noteTx`. No hash is stored.
    throw_before_note: bool,
    /// Return unknown before `noteTx`. The port still remembers the hash for a repeat.
    unknown_without_hash: bool,
    /// Return sent with a blank hash. The port still remembers the hash for a repeat.
    blank_sent_next: bool,
    unwired_next: bool,
    reject_next: bool,
    /// Store a hash, then return rejected.
    reject_after_note: bool,
    by_key: HashMap<String, String>,
    reads: u32,
}

type QuoteOf = Box<dyn Fn(i128) -> FillQuote + Send>;
type ReceiptOf = Box<dyn Fn(&mut FillState, &str) -> Receipt + Send>;

/// Holds a send open until released (`fill.pause`), saying when it is entered (`onSendEntered`).
#[derive(Default)]
struct Gate {
    entered: Mutex<bool>,
    entered_cv: Condvar,
    open: Mutex<bool>,
    open_cv: Condvar,
}

impl Gate {
    fn wait_entered(&self) {
        let mut e = self.entered.lock().unwrap();
        while !*e {
            e = self.entered_cv.wait(e).unwrap();
        }
    }
    fn release(&self) {
        *self.open.lock().unwrap() = true;
        self.open_cv.notify_all();
    }
    fn pass(&self) {
        *self.entered.lock().unwrap() = true;
        self.entered_cv.notify_all();
        let mut o = self.open.lock().unwrap();
        while !*o {
            o = self.open_cv.wait(o).unwrap();
        }
    }
}

struct ScriptFill {
    s: Mutex<FillState>,
    quote_of: Mutex<QuoteOf>,
    receipt: Mutex<ReceiptOf>,
    on_noted: Mutex<Option<Box<dyn Fn() + Send>>>,
    gate: Mutex<Option<Arc<Gate>>>,
}

impl ScriptFill {
    fn new() -> Arc<ScriptFill> {
        Arc::new(ScriptFill {
            s: Mutex::new(FillState::default()),
            quote_of: Mutex::new(Box::new(|amount_in| FillQuote::Ok {
                take: amount_in,
                out: amt("10"),
            })),
            receipt: Mutex::new(Box::new(|_, _| Receipt::Success)),
            on_noted: Mutex::new(None),
            gate: Mutex::new(None),
        })
    }
    fn st(&self) -> MutexGuard<'_, FillState> {
        self.s.lock().unwrap()
    }
    fn set_receipt(&self, f: impl Fn(&mut FillState, &str) -> Receipt + Send + 'static) {
        *self.receipt.lock().unwrap() = Box::new(f);
    }
    fn set_quote(&self, f: impl Fn(i128) -> FillQuote + Send + 'static) {
        *self.quote_of.lock().unwrap() = Box::new(f);
    }
    fn send_calls(&self) -> usize {
        self.st().send_calls
    }
    fn sent(&self) -> Vec<Sent> {
        self.st().sent.clone()
    }
    fn keys(&self) -> Vec<String> {
        self.st().keys.clone()
    }
}

fn tx_of(text: &str) -> String {
    let d = Sha256::digest(text.as_bytes());
    format!(
        "0x{}",
        d.iter().map(|b| format!("{b:02x}")).collect::<String>()
    )
}

struct FillHandle(Arc<ScriptFill>);

impl FillPort for FillHandle {
    fn quote(&self, input: &QuoteInput<'_>) -> FillQuote {
        let st = self.0.st();
        let reserved = input.reserved;
        let pool = st.sticky_pool.or(st.liquidity);
        let free = pool.map(|p| if p > reserved { p - reserved } else { 0 });
        if free.is_some_and(|f| f <= 0) {
            return FillQuote::InsufficientLiquidity;
        }
        let quoted = (self.0.quote_of.lock().unwrap())(input.amount_in);
        if let (FillQuote::Ok { take, .. }, Some(free)) = (&quoted, free)
            && *take > free
        {
            return FillQuote::InsufficientLiquidity;
        }
        quoted
    }

    fn send(
        &self,
        input: &SendInput<'_>,
        note: &mut dyn FnMut(&str) -> Result<(), String>,
    ) -> Result<FillSend, String> {
        let mut st = self.0.st();
        st.send_calls += 1;
        st.keys.push(input.key.to_owned());
        // Injected answers apply even on a repeat; they do not drop the hash the port already recorded.
        if st.reject_next {
            st.reject_next = false;
            return Ok(FillSend::Rejected { reverted: true });
        }
        if st.unwired_next {
            st.unwired_next = false;
            return Ok(FillSend::Unwired);
        }
        if st.throw_before_note {
            st.throw_before_note = false;
            return Err("died before the hash was recorded".to_owned());
        }
        if let Some(existing) = st.by_key.get(input.key).cloned() {
            note(&existing).unwrap();
            return Ok(FillSend::Sent { tx_hash: existing });
        }
        let sent = Sent {
            key: input.key.to_owned(),
            maker: input.maker.to_owned(),
            take: input.take,
            min_out: input.min_out,
        };
        if st.unknown_without_hash || st.blank_sent_next {
            let blank = st.blank_sent_next;
            st.unknown_without_hash = false;
            st.blank_sent_next = false;
            st.by_key.insert(input.key.to_owned(), tx_of(input.key));
            st.sent.push(sent);
            return Ok(if blank {
                FillSend::Sent {
                    tx_hash: "  ".to_owned(),
                }
            } else {
                FillSend::Unknown { tx_hash: None }
            });
        }
        if st.reject_after_note {
            st.reject_after_note = false;
            note(&tx_of(&format!("noted:{}", input.key))).unwrap();
            return Ok(FillSend::Rejected { reverted: true });
        }
        if st.sticky_pool.is_none()
            && let Some(l) = st.liquidity
        {
            if input.take > l {
                return Ok(FillSend::Rejected { reverted: false });
            }
            st.liquidity = Some(l - input.take);
        }
        let tx = tx_of(input.key);
        st.by_key.insert(input.key.to_owned(), tx.clone());
        note(&tx).unwrap();
        if let Some(f) = self.0.on_noted.lock().unwrap().as_ref() {
            f();
        }
        st.sent.push(sent);
        if st.throw_next {
            st.throw_next = false;
            return Err("died after the send was recorded".to_owned());
        }
        if st.crash_next {
            st.crash_next = false;
            return Ok(FillSend::Unknown { tx_hash: None });
        }
        drop(st);
        let gate = self.0.gate.lock().unwrap().clone();
        if let Some(g) = gate {
            g.pass();
        }
        Ok(FillSend::Sent { tx_hash: tx })
    }

    fn read(&self, tx_hash: &str) -> Receipt {
        let f = self.0.receipt.lock().unwrap();
        let mut st = self.0.st();
        st.reads += 1;
        f(&mut st, tx_hash)
    }
}

// ── the harness ─────────────────────────────────────────────────────────────────────────────────────────────────────

fn fresh_dir() -> PathBuf {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let dir = std::env::temp_dir().join(format!(
        "svc-dex-keeper-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

struct H {
    deps: Option<Deps>,
    dir: PathBuf,
    price: Arc<ScriptPrice>,
    fill: Arc<ScriptFill>,
}

fn harness(price: &Arc<ScriptPrice>, fill: &Arc<ScriptFill>) -> H {
    harness_in(fresh_dir(), settings(), price, fill)
}

/// The book in `dir`, as a process (re)started there opens it.
fn harness_in(
    dir: PathBuf,
    settings: Settings,
    price: &Arc<ScriptPrice>,
    fill: &Arc<ScriptFill>,
) -> H {
    let deps = Deps {
        settings,
        price: Box::new(PriceHandle(Arc::clone(price))),
        fill: Box::new(FillHandle(Arc::clone(fill))),
        book: Mutex::new(Book::open(&dir).unwrap()),
    };
    H {
        deps: Some(deps),
        dir,
        price: Arc::clone(price),
        fill: Arc::clone(fill),
    }
}

fn s(v: &Json, k: &str) -> String {
    match v.get(k) {
        Some(Json::String(t)) => t.clone(),
        other => panic!("{k} is not a string: {other:?}"),
    }
}

fn arr(v: &Json, k: &str) -> Vec<Json> {
    match v.get(k) {
        Some(Json::Array(a)) => a.clone(),
        other => panic!("{k} is not a list: {other:?}"),
    }
}

fn is_tx(v: Option<&Json>) -> bool {
    matches!(v, Some(Json::String(t)) if t.len() == 66 && t.starts_with("0x") && t[2..].bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()))
}

impl H {
    fn d(&self) -> &Deps {
        self.deps.as_ref().unwrap()
    }
    fn book(&self) -> MutexGuard<'_, Book> {
        self.d().book.lock().unwrap()
    }
    fn tick(&self, at: Instant, id: &str) -> Tick {
        run_tick(self.d(), move || at, id).unwrap()
    }
    /// A tick with other settings or another fill port over the same book.
    fn tick_with(
        &mut self,
        settings: Option<Settings>,
        fill: Option<Box<dyn FillPort>>,
        at: Instant,
        id: &str,
    ) {
        let old = self.deps.take().unwrap();
        let book = old.book.into_inner().unwrap();
        let swapped = Deps {
            settings: settings.unwrap_or_else(|| old.settings.clone()),
            price: Box::new(PriceHandle(Arc::clone(&self.price))),
            fill: fill.unwrap_or_else(|| Box::new(FillHandle(Arc::clone(&self.fill)))),
            book: Mutex::new(book),
        };
        run_tick(&swapped, move || at, id).unwrap();
        self.deps = Some(Deps {
            settings: old.settings,
            price: Box::new(PriceHandle(Arc::clone(&self.price))),
            fill: Box::new(FillHandle(Arc::clone(&self.fill))),
            book: Mutex::new(swapped.book.into_inner().unwrap()),
        });
    }
    fn create_as(&self, user: &str, order: &TriggerOrder) -> Json {
        trigger::create(self.d(), Some(user), order, now()).unwrap()
    }
    fn create(&self, over: &[(&str, &str)]) -> String {
        s(&self.create_as(USER, &placed(over)), "orderHash")
    }
    fn refused_code(&self, user: &str, order: &TriggerOrder) -> String {
        trigger::create(self.d(), Some(user), order, now())
            .unwrap_err()
            .code
    }
    fn get(&self, hash: &str) -> Json {
        trigger::get(self.d(), Some(USER), hash).unwrap()
    }
    fn state(&self, hash: &str) -> String {
        s(&self.get(hash), "state")
    }
    fn reasons(&self, hash: &str) -> Vec<String> {
        self.book()
            .attempts(hash)
            .into_iter()
            .map(|a| a.reason)
            .collect()
    }
    /// `order.attempts` as the maker reads it.
    fn attempt_reasons(&self, hash: &str) -> Vec<String> {
        let a = trigger::attempts(self.d(), Some(USER), hash).unwrap();
        arr(&a, "attempts").iter().map(|r| s(r, "reason")).collect()
    }
    fn reserved(&self) -> i128 {
        self.book().reserved(&pair())
    }
    fn states(&self) -> Vec<String> {
        let ids = self.book().ids();
        let mut v: Vec<String> = ids
            .iter()
            .map(|id| self.book().live(id).unwrap().state.to_owned())
            .collect();
        v.sort();
        v
    }
    fn len(&self) -> usize {
        self.book().len()
    }
}

/// One order's row as the files on disk hold it now (the order file, then the journal's complete lines over it).
fn disk_row(dir: &Path, hash: &str) -> Option<Json> {
    let mut found = None;
    if let Ok(text) = std::fs::read_to_string(dir.join("dex.orders.json"))
        && let Some(Json::Array(rows)) = json::parse(&text).unwrap().get("orders")
    {
        found = rows.iter().find(|r| s(r, "orderHash") == hash).cloned();
    }
    if let Ok(bytes) = std::fs::read(dir.join("dex.orders.journal")) {
        let written = &bytes[..bytes.iter().position(|&b| b == 0).unwrap_or(bytes.len())];
        let text = String::from_utf8(written.to_vec()).unwrap();
        let complete = text.rfind('\n').map_or("", |e| &text[..e]);
        for line in complete.split('\n').filter(|l| !l.is_empty()) {
            let row = json::parse(line).unwrap();
            if s(&row, "orderHash") == hash {
                found = Some(row);
            }
        }
    }
    found
}

fn fired() -> (Arc<ScriptPrice>, Arc<ScriptFill>) {
    let price = ScriptPrice::new();
    price.set(ok_price("106", NOW));
    (price, ScriptFill::new())
}

// ── the cases ───────────────────────────────────────────────────────────────────────────────────────────────────────

#[test]
fn the_test_key_is_the_maker_viem_names() {
    assert_eq!(maker(), "0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a");
}

#[test]
fn is_idempotent_for_the_same_recovered_signature_and_a_second_session_replays() {
    let h = harness(&ScriptPrice::new(), &ScriptFill::new());
    let first_input = placed(&[("amountIn", "100.0")]);
    let first = h.create_as(USER, &first_input);
    let second = h.create_as(USER, &placed(&[("amountIn", "100")]));
    assert_eq!(second.get("replayed"), Some(&Json::Bool(true)));
    assert_eq!(s(&second, "orderHash"), s(&first, "orderHash"));
    assert_eq!(h.len(), 1);
    let again = placed(&[("expiry", "2026-10-25T00:00:00.000Z")]);
    let (a, b) = std::thread::scope(|sc| {
        let a = sc.spawn(|| h.create_as(USER, &again));
        let b = sc.spawn(|| h.create_as(USER, &again));
        (a.join().unwrap(), b.join().unwrap())
    });
    assert_eq!(s(&a, "orderHash"), s(&b, "orderHash"));
    let replayed = [&a, &b]
        .iter()
        .filter(|r| r.get("replayed") == Some(&Json::Bool(true)))
        .count();
    assert_eq!(replayed, 1);
    assert_eq!(h.len(), 2);
    let replay = h.create_as(OTHER, &first_input);
    assert_eq!(replay.get("replayed"), Some(&Json::Bool(true)));
    assert_eq!(s(&replay, "orderHash"), s(&first, "orderHash"));
    let hash = s(&first, "orderHash");
    assert_eq!(
        s(&trigger::get(h.d(), Some(OTHER), &hash).unwrap(), "state"),
        "open"
    );
    assert_eq!(
        trigger::get(h.d(), Some(STRANGER), &hash).unwrap_err().code,
        "dex.order.not_found"
    );
}

#[test]
fn a_dummy_signature_does_not_occupy_the_hash_and_a_blank_domain_stores_nothing() {
    let h = harness(&ScriptPrice::new(), &ScriptFill::new());
    assert_eq!(
        h.refused_code(USER, &typed(&[])),
        "dex.order.signature_invalid"
    );
    assert_eq!(h.len(), 0);
    let created = h.create_as(OTHER, &placed(&[]));
    assert_eq!(created.get("replayed"), Some(&Json::Bool(false)));
    assert_eq!(h.len(), 1);
    let replay = h.create_as(USER, &placed(&[]));
    assert_eq!(replay.get("replayed"), Some(&Json::Bool(true)));
    assert_eq!(s(&replay, "orderHash"), s(&created, "orderHash"));

    let blank = harness_in(
        fresh_dir(),
        Settings {
            order_domain: None,
            ..settings()
        },
        &ScriptPrice::new(),
        &ScriptFill::new(),
    );
    assert_eq!(
        blank.refused_code(USER, &typed(&[])),
        "dex.order.domain_unset"
    );
    assert_eq!(blank.len(), 0);
}

#[test]
fn step_3_sell_above_stays_open_at_104_and_fills_once_at_106() {
    let (price, fill) = (ScriptPrice::new(), ScriptFill::new());
    let h = harness(&price, &fill);
    let hash = h.create(&[]);
    h.tick(now(), "below");
    assert!(fill.sent().is_empty());
    let open = h.get(&hash);
    assert_eq!(s(&open, "state"), "open");
    assert_eq!(s(&open, "remaining"), "100");
    assert_eq!(h.attempt_reasons(&hash), ["predicate_false"]);

    price.set(ok_price("106", NOW));
    h.tick(now(), "cross");
    let filled = h.get(&hash);
    assert_eq!(s(&filled, "state"), "filled");
    assert_eq!(s(&filled, "remaining"), "0");
    let fills = arr(&filled, "fills");
    assert_eq!(fills.len(), 1);
    assert_eq!(s(&fills[0], "amountOut"), "10");
    assert_eq!(s(&fills[0], "minOut"), "10");
    let sent = fill.sent();
    assert_eq!(sent[0].maker, maker());
    assert_eq!(sent[0].key, key(&hash, 1));
    assert_eq!(sent[0].min_out, amt("10"));
}

#[test]
fn fills_each_variant_only_on_its_own_side_of_the_trigger() {
    for (variant, px, fills) in [
        ("buy_above", "99", false),
        ("buy_above", "100", true),
        ("buy_below", "101", false),
        ("buy_below", "100", true),
        ("sell_above", "104", false),
        ("sell_above", "105", true),
        ("sell_below", "101", false),
        ("sell_below", "100", true),
    ] {
        let (price, fill) = (ScriptPrice::new(), ScriptFill::new());
        price.set(ok_price(px, NOW));
        let h = harness(&price, &fill);
        let trigger = if variant == "sell_above" {
            "105"
        } else {
            "100"
        };
        let hash = h.create(&[("variant", variant), ("triggerPrice", trigger)]);
        h.tick(now(), &format!("{variant}{px}"));
        assert_eq!(
            h.state(&hash),
            if fills { "filled" } else { "open" },
            "{variant} at {px}"
        );
        assert_eq!(fill.sent().len(), usize::from(fills), "{variant} at {px}");
    }
}

#[test]
fn a_partial_fill_of_40_leaves_60_and_the_next_fill_cannot_exceed_it() {
    let (price, fill) = fired();
    let quoted_remaining = Arc::new(AtomicUsize::new(0));
    let q = Arc::clone(&quoted_remaining);
    fill.set_quote(move |amount_in| {
        if amount_in == amt("100") {
            return FillQuote::Ok {
                take: amt("40"),
                out: amt("4"),
            };
        }
        if q.fetch_add(1, Ordering::Relaxed) == 0 {
            return FillQuote::Ok {
                take: amt("70"),
                out: amt("100"),
            };
        }
        FillQuote::Ok {
            take: amount_in,
            out: amt("6"),
        }
    });
    let h = harness(&price, &fill);
    let hash = h.create(&[]);
    h.tick(now(), "part");
    assert_eq!(s(&h.get(&hash), "remaining"), "60");
    h.tick(now(), "too-big");
    let held = h.get(&hash);
    assert_eq!(s(&held, "remaining"), "60");
    assert_eq!(s(&held, "state"), "open");
    assert_eq!(fill.sent().len(), 1);
    h.tick(now(), "rest");
    let done = h.get(&hash);
    assert_eq!(s(&done, "remaining"), "0");
    assert_eq!(s(&done, "state"), "filled");
    let sent = fill.sent();
    assert_eq!(sent[1].take, amt("60"));
    assert_eq!(sent[1].key, key(&hash, 2));
}

#[test]
fn order_fill_never_below_min_out() {
    use svc_dex::order::math::min_out_for_fill;
    assert_eq!(
        min_out_for_fill(amt("100"), amt("100"), amt("10")),
        amt("10")
    );
    assert_eq!(min_out_for_fill(amt("40"), amt("100"), amt("10")), amt("4"));
    let partial = min_out_for_fill(amt("1"), amt("3"), amt("1"));
    assert!(partial * 3 >= amt("1"));

    let (price, fill) = fired();
    fill.set_quote(|_| FillQuote::Ok {
        take: amt("100"),
        out: amt("9"),
    });
    let h = harness(&price, &fill);
    let hash = h.create(&[]);
    h.tick(now(), "under");
    assert!(fill.sent().is_empty());
    let view = h.get(&hash);
    assert_eq!(s(&view, "state"), "open");
    assert_eq!(s(&view, "remaining"), "100");
    assert!(
        h.attempt_reasons(&hash)
            .contains(&"insufficient_liquidity".to_owned())
    );
}

#[test]
fn a_stale_or_disagreeing_oracle_leaves_the_order_open() {
    let (price, fill) = (ScriptPrice::new(), ScriptFill::new());
    price.set(PriceRead::Stale);
    let h = harness(&price, &fill);
    let hash = h.create(&[]);
    h.tick(now(), "stale");
    price.set(PriceRead::Disagree);
    h.tick(now(), "disagree");
    price.set(ok_price("106", "2026-10-22T00:00:00.000Z"));
    h.tick(now(), "old");
    price.set(ok_price("106", "2026-10-23T00:00:10.000Z"));
    h.tick(now(), "future");
    assert_eq!(h.state(&hash), "open");
    assert!(fill.sent().is_empty());
    // The old and the future reading are both stale: one row, since the reason did not change.
    assert_eq!(
        h.attempt_reasons(&hash),
        ["oracle_stale", "oracle_disagree", "oracle_stale"]
    );
}

#[test]
fn does_not_fill_when_the_freshness_bound_or_the_feed_or_the_rail_is_blank() {
    let (price, fill) = fired();
    let loose = Settings {
        oracle_max_age_ms: None,
        ..settings()
    };
    let mut h = harness_in(fresh_dir(), loose.clone(), &price, &fill);
    let hash = h.create(&[]);
    h.tick(now(), "no-age");
    price.set(PriceRead::Unwired);
    h.tick_with(Some(settings()), None, now(), "no-feed");
    price.set(ok_price("106", NOW));
    h.tick_with(Some(settings()), Some(Box::new(Unwired)), now(), "no-rail");
    assert!(fill.sent().is_empty());
    assert_eq!(
        h.attempt_reasons(&hash),
        [
            "dex.order.oracle_max_age_unset",
            "feed.market",
            "rail.crypto"
        ]
    );
}

#[test]
fn order_crash_after_send_reconciles_by_hash() {
    let (price, fill) = fired();
    fill.st().crash_next = true;
    let h = harness(&price, &fill);
    let hash = h.create(&[]);
    h.tick(now(), "send");
    let mid = h.get(&hash);
    assert_eq!(s(&mid, "state"), "executing");
    assert!(is_tx(mid.get("pendingFill").unwrap().get("txHash")));
    assert_eq!(fill.sent().len(), 1);
    assert_eq!(fill.send_calls(), 1);
    price.set(PriceRead::Stale);
    h.tick(now(), "reconcile");
    let done = h.get(&hash);
    assert_eq!(s(&done, "state"), "filled");
    assert_eq!(s(&done, "remaining"), "0");
    assert_eq!(fill.sent().len(), 1);
    assert_eq!(fill.send_calls(), 1);
    assert_eq!(s(&arr(&done, "fills")[0], "key"), fill.sent()[0].key);
}

#[test]
fn a_thrown_send_is_reconciled_by_the_same_key_and_a_pending_receipt_does_not_send_twice() {
    let (price, fill) = fired();
    fill.st().throw_next = true;
    let h = harness(&price, &fill);
    let hash = h.create(&[]);
    h.tick(now(), "throw");
    h.tick(now(), "after-throw");
    assert_eq!(h.state(&hash), "filled");
    assert_eq!(fill.sent().len(), 1);

    let pending = ScriptFill::new();
    pending.set_receipt(|st, _| {
        if st.reads == 1 {
            Receipt::Pending
        } else {
            Receipt::Success
        }
    });
    let second = harness(&price, &pending);
    let row = second.create(&[]);
    second.tick(now(), "pend");
    assert_eq!(second.state(&row), "executing");
    second.tick(now(), "mined");
    assert_eq!(second.state(&row), "filled");
    assert_eq!(pending.sent().len(), 1);
}

#[test]
fn a_reverted_fill_returns_to_open_and_the_next_fill_uses_the_next_round() {
    let (price, fill) = fired();
    fill.set_receipt(|st, _| {
        if st.reads == 1 {
            Receipt::Reverted
        } else {
            Receipt::Success
        }
    });
    let h = harness(&price, &fill);
    let hash = h.create(&[]);
    h.tick(now(), "revert");
    let open = h.get(&hash);
    assert_eq!(s(&open, "state"), "open");
    assert_eq!(s(&open, "remaining"), "100");
    h.tick(now(), "again");
    assert_eq!(h.state(&hash), "filled");
    let keys: Vec<String> = fill.sent().into_iter().map(|r| r.key).collect();
    assert_eq!(keys, [key(&hash, 1), key(&hash, 2)]);
}

#[test]
fn expires_without_filling_and_two_ticks_cannot_both_take_the_remaining_size() {
    let (price, fill) = fired();
    let h = harness(&price, &fill);
    let hash = h.create(&[]);
    h.tick(Instant(ms("2026-10-24T00:00:01.000Z")), "expired");
    assert_eq!(h.state(&hash), "expired");
    assert!(fill.sent().is_empty());

    let (live_price, live_fill) = fired();
    let live = harness(&live_price, &live_fill);
    live.create(&[]);
    std::thread::scope(|sc| {
        let a = sc.spawn(|| run_tick(live.d(), now, "c1").unwrap());
        let b = sc.spawn(|| run_tick(live.d(), now, "c2").unwrap());
        a.join().unwrap();
        b.join().unwrap();
    });
    assert_eq!(live_fill.sent().len(), 1);
    assert_eq!(live.len(), 1);
}

#[test]
fn two_orders_that_together_exceed_pool_liquidity_admit_only_what_fits() {
    let (price, fill) = fired();
    fill.st().liquidity = Some(amt("100"));
    let h = harness(&price, &fill);
    h.create(&[]);
    h.create(&[("expiry", "2026-10-25T00:00:00.000Z")]);
    h.tick(now(), "cap");
    let sent = fill.sent();
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].take, amt("100"));
    assert_eq!(fill.st().liquidity, Some(0));
    let ids = h.book().ids();
    let reasons: Vec<String> = ids.iter().flat_map(|id| h.reasons(id)).collect();
    assert!(
        reasons.contains(&"insufficient_liquidity".to_owned()),
        "{reasons:?}"
    );
}

#[test]
fn keeps_the_attempt_log_flat_across_many_ticks_on_an_unwired_port_and_bounded_when_reasons_change()
{
    let (price, fill) = (ScriptPrice::new(), ScriptFill::new());
    price.set(PriceRead::Unwired);
    let h = harness(&price, &fill);
    let hash = h.create(&[]);
    for n in 0..500 {
        h.tick(now(), &format!("t{n}"));
    }
    assert_eq!(h.reasons(&hash), ["feed.market"]);
    let raw = std::fs::read_to_string(h.dir.join("dex.order_attempts.json")).unwrap();
    assert_eq!(arr(&json::parse(&raw).unwrap(), "attempts").len(), 1);

    for n in 0..200 {
        price.set(if n % 2 == 0 {
            PriceRead::Stale
        } else {
            PriceRead::Unwired
        });
        h.tick(now(), &format!("flip{n}"));
    }
    assert_eq!(h.reasons(&hash).len(), ATTEMPT_TAIL);
    assert_eq!(h.attempt_reasons(&hash).len(), ATTEMPT_TAIL);
    let reopened = Book::open(&h.dir).unwrap();
    let tail = reopened.attempts(&hash);
    assert_eq!(tail.len(), ATTEMPT_TAIL);
    assert_eq!(tail.last().unwrap().tick, "flip199");
}

#[test]
fn repeats_one_attempt_for_one_tick_id_and_does_not_start_a_keeper_when_the_interval_is_blank() {
    let (price, fill) = (ScriptPrice::new(), ScriptFill::new());
    let mut h = harness(&price, &fill);
    let hash = h.create(&[]);
    h.tick(now(), "same");
    h.tick(now(), "same");
    h.tick(now(), "other");
    // The same reason on a new tick is not a new row.
    assert_eq!(h.attempt_reasons(&hash).len(), 1);
    assert_eq!(
        run_tick(h.d(), now, "  ").unwrap_err().code,
        "dex.order.tick_unset"
    );

    // The keeper ticks on the wall clock, past this order's expiry: a tick that ran marks it expired.
    let deps = Arc::new(h.deps.take().unwrap());
    let stop = keeper::start(Arc::clone(&deps), None, |_| {});
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(
        deps.book.lock().unwrap().live(&hash).unwrap().state,
        "open",
        "a blank interval ticked"
    );
    stop.store(true, Ordering::Relaxed);
    let running = keeper::start(Arc::clone(&deps), Some(20), |_| {});
    let deadline = std::time::Instant::now() + Duration::from_secs(10);
    while deps.book.lock().unwrap().live(&hash).unwrap().state != "expired" {
        assert!(
            std::time::Instant::now() < deadline,
            "a 20 ms keeper never ticked"
        );
        std::thread::sleep(Duration::from_millis(20));
    }
    running.store(true, Ordering::Relaxed);
}

#[test]
fn a_thrown_send_keeps_the_stored_hash_and_the_next_tick_does_not_send_a_new_round() {
    let (price, fill) = fired();
    fill.st().throw_next = true;
    fill.set_receipt(|_, _| Receipt::Pending);
    let h = harness(&price, &fill);
    let hash = h.create(&[]);
    let (dir, watched) = (h.dir.clone(), hash.clone());
    let checked = Arc::new(AtomicUsize::new(0));
    let seen = Arc::clone(&checked);
    *fill.on_noted.lock().unwrap() = Some(Box::new(move || {
        // On disk before `send` answers: executing, with the hash.
        let row = disk_row(&dir, &watched).unwrap();
        assert_eq!(s(&row, "state"), "executing");
        assert!(is_tx(row.get("executing").unwrap().get("txHash")));
        seen.fetch_add(1, Ordering::Relaxed);
    }));
    h.tick(now(), "throw");
    h.tick(now(), "again");
    assert_eq!(checked.load(Ordering::Relaxed), 1);
    assert_eq!(fill.send_calls(), 1);
    assert_eq!(fill.keys(), [key(&hash, 1)]);
    let view = h.get(&hash);
    assert_eq!(s(&view, "state"), "executing");
    assert_eq!(
        view.get("pendingFill").unwrap().get("round"),
        Some(&Json::int(1))
    );
    assert_eq!(s(&view, "remaining"), "100");
}

#[test]
fn a_definite_non_broadcast_clears_and_an_unknown_send_stays_on_round_1() {
    let price = ScriptPrice::new();
    price.set(ok_price("106", NOW));

    let thrown = ScriptFill::new();
    thrown.st().throw_before_note = true;
    let first = harness(&price, &thrown);
    let created = first.create(&[]);
    first.tick(now(), "throw");
    let cleared = first.get(&created);
    assert_eq!(s(&cleared, "state"), "open");
    assert_eq!(cleared.get("pendingFill"), Some(&Json::Null));
    assert_eq!(s(&cleared, "remaining"), "100");
    assert_eq!(thrown.keys(), [key(&created, 1)]);
    assert!(first.reasons(&created).contains(&"reverted".to_owned()));
    assert_eq!(first.reserved(), 0);

    let rejected = ScriptFill::new();
    rejected.st().reject_next = true;
    let second = harness(&price, &rejected);
    let r = second.create(&[("expiry", "2026-10-25T00:00:00.000Z")]);
    second.tick(now(), "reject");
    assert_eq!(second.state(&r), "open");
    assert_eq!(rejected.keys(), [key(&r, 1)]);
    assert_eq!(second.reasons(&r), ["reverted"]);

    let unwired = ScriptFill::new();
    unwired.st().unwired_next = true;
    let third = harness(&price, &unwired);
    let u = third.create(&[("expiry", "2026-10-26T00:00:00.000Z")]);
    third.tick(now(), "unwired");
    assert_eq!(third.state(&u), "open");
    assert_eq!(unwired.keys(), [key(&u, 1)]);
    assert_eq!(third.reasons(&u), ["rail.crypto"]);

    let unknown = ScriptFill::new();
    unknown.st().unknown_without_hash = true;
    unknown.st().sticky_pool = Some(amt("100"));
    let fourth = harness(&price, &unknown);
    let k = fourth.create(&[("expiry", "2026-10-27T00:00:00.000Z")]);
    let held_off = fourth.create(&[("expiry", "2026-10-27T12:00:00.000Z")]);
    fourth.tick(now(), "unknown");
    {
        let book = fourth.book();
        let e = book.live(&k).unwrap().executing.clone().unwrap();
        assert!(e.uncertain);
        assert_eq!(e.tx_hash, None);
    }
    assert_eq!(fourth.state(&held_off), "open");
    fourth.book().clear_executing(&k).unwrap();
    assert_eq!(fourth.state(&k), "executing");
    unknown.st().reject_next = true;
    fourth.tick(now(), "later");
    let after = fourth.get(&k);
    assert_eq!(s(&after, "state"), "executing");
    assert_eq!(s(after.get("pendingFill").unwrap(), "key"), key(&k, 1));
    assert_eq!(
        after.get("pendingFill").unwrap().get("txHash"),
        Some(&Json::Null)
    );
    assert!(
        fourth
            .book()
            .live(&k)
            .unwrap()
            .executing
            .as_ref()
            .unwrap()
            .uncertain
    );
    assert_eq!(unknown.keys(), [key(&k, 1), key(&k, 1)]);
    assert!(fourth.reasons(&k).is_empty());
    assert_eq!(fourth.reserved(), amt("100"));
    assert_eq!(fourth.state(&held_off), "open");
    unknown.set_receipt(|_, _| Receipt::Pending);
    fourth.tick(now(), "further");
    let still = fourth.get(&k);
    assert_eq!(s(&still, "state"), "executing");
    assert_eq!(s(still.get("pendingFill").unwrap(), "key"), key(&k, 1));
    assert!(is_tx(still.get("pendingFill").unwrap().get("txHash")));
    assert!(unknown.keys().iter().all(|x| *x == key(&k, 1)));
    assert_eq!(unknown.sent().len(), 1);
    assert_eq!(fourth.reserved(), amt("100"));
    assert_eq!(fourth.state(&held_off), "open");

    let thrown_later = ScriptFill::new();
    thrown_later.st().unknown_without_hash = true;
    let sixth = harness(&price, &thrown_later);
    let t = sixth.create(&[("expiry", "2026-10-29T00:00:00.000Z")]);
    sixth.tick(now(), "unknown-throw");
    thrown_later.st().throw_before_note = true;
    sixth.tick(now(), "later-throw");
    assert_eq!(sixth.state(&t), "executing");
    {
        let book = sixth.book();
        let e = book.live(&t).unwrap().executing.clone().unwrap();
        assert_eq!(e.tx_hash, None);
        assert_eq!(e.key, key(&t, 1));
    }
    thrown_later.set_receipt(|_, _| Receipt::Pending);
    sixth.tick(now(), "further-throw");
    assert!(thrown_later.keys().iter().all(|x| *x == key(&t, 1)));
    assert_eq!(thrown_later.sent().len(), 1);
    assert_eq!(sixth.reserved(), amt("100"));

    let unwired_later = ScriptFill::new();
    unwired_later.st().unknown_without_hash = true;
    let seventh = harness(&price, &unwired_later);
    let w = seventh.create(&[("expiry", "2026-10-30T00:00:00.000Z")]);
    seventh.tick(now(), "unknown-unwired");
    unwired_later.st().unwired_next = true;
    seventh.tick(now(), "later-unwired");
    assert_eq!(seventh.state(&w), "executing");
    assert_eq!(
        seventh
            .book()
            .live(&w)
            .unwrap()
            .executing
            .as_ref()
            .unwrap()
            .tx_hash,
        None
    );
    assert!(seventh.reasons(&w).is_empty());
    unwired_later.set_receipt(|_, _| Receipt::Pending);
    seventh.tick(now(), "further-unwired");
    assert!(unwired_later.keys().iter().all(|x| *x == key(&w, 1)));
    assert_eq!(unwired_later.sent().len(), 1);
    assert!(is_tx(
        seventh.get(&w).get("pendingFill").unwrap().get("txHash")
    ));
    assert_eq!(seventh.reserved(), amt("100"));

    let noted = ScriptFill::new();
    noted.st().reject_after_note = true;
    noted.set_receipt(|_, _| Receipt::Pending);
    let fifth = harness(&price, &noted);
    let n = fifth.create(&[("expiry", "2026-10-28T00:00:00.000Z")]);
    fifth.tick(now(), "noted");
    let held = fifth.get(&n);
    assert_eq!(s(&held, "state"), "executing");
    assert!(is_tx(held.get("pendingFill").unwrap().get("txHash")));
    assert_eq!(noted.keys(), [key(&n, 1)]);
    assert!(fifth.reasons(&n).is_empty());
    assert_eq!(fifth.reserved(), amt("100"));
}

#[test]
fn two_orders_of_100_against_a_pool_of_100_do_not_both_send_while_one_read_is_pending_or_unwired() {
    let (price, fill) = fired();
    fill.st().sticky_pool = Some(amt("100"));
    fill.set_receipt(|_, _| Receipt::Unwired);
    let h = harness(&price, &fill);
    h.create(&[]);
    h.create(&[("expiry", "2026-10-25T00:00:00.000Z")]);
    h.tick(now(), "unwired");
    assert_eq!(fill.sent().len(), 1);
    assert_eq!(fill.sent()[0].take, amt("100"));
    assert_eq!(h.reserved(), amt("100"));
    h.tick(now(), "still-unwired");
    assert_eq!(fill.send_calls(), 1);
    assert_eq!(h.reserved(), amt("100"));

    fill.set_receipt(|_, _| Receipt::Pending);
    h.tick(now(), "pending");
    assert_eq!(fill.send_calls(), 1);
    assert_eq!(h.reserved(), amt("100"));
    assert_eq!(h.states(), ["executing", "open"]);

    // A restart over the same directory (the old process gone without a clean close).
    let dir = h.dir.clone();
    drop(h);
    let fill2 = ScriptFill::new();
    fill2.st().sticky_pool = Some(amt("100"));
    fill2.set_receipt(|_, _| Receipt::Pending);
    let resumed = harness_in(dir, settings(), &price, &fill2);
    assert_eq!(resumed.reserved(), amt("100"));
    resumed.tick(now(), "restart");
    assert_eq!(fill2.send_calls(), 0);
    assert_eq!(resumed.reserved(), amt("100"));

    fill2.set_receipt(|st, _| {
        st.sticky_pool = Some(0);
        Receipt::Success
    });
    resumed.tick(now(), "mined");
    assert_eq!(fill2.send_calls(), 0);
    assert_eq!(resumed.reserved(), 0);
    assert_eq!(resumed.states(), ["filled", "open"]);
}

#[test]
fn an_expired_executing_order_does_not_open_a_new_round() {
    let (price, fill) = fired();
    let h = harness(&price, &fill);
    let hash = h.create(&[]);
    let started = h
        .book()
        .begin_fill(&hash, amt("100"), amt("10"), amt("10"))
        .unwrap()
        .unwrap();
    assert!(!started.uncertain);
    assert_eq!(started.tx_hash, None);
    assert_eq!(h.reserved(), amt("100"));
    h.tick(Instant(ms("2026-10-24T00:00:01.000Z")), "expired");
    assert_eq!(fill.send_calls(), 0);
    assert_eq!(h.state(&hash), "expired");
    assert_eq!(h.get(&hash).get("pendingFill"), Some(&Json::Null));
    assert_eq!(h.reserved(), 0);

    let fill_u = ScriptFill::new();
    fill_u.st().unknown_without_hash = true;
    let u = harness(&price, &fill_u);
    let row = u.create(&[("expiry", "2026-10-25T00:00:00.000Z")]);
    u.tick(now(), "unknown");
    assert_eq!(fill_u.send_calls(), 1);
    assert_eq!(fill_u.sent().len(), 1);
    {
        let book = u.book();
        let e = book.live(&row).unwrap().executing.clone().unwrap();
        assert!(e.uncertain);
        assert_eq!(e.tx_hash, None);
    }
    let dir = u.dir.clone();
    drop(u);
    let resumed = harness_in(dir, settings(), &price, &fill_u);
    let past = Instant(ms("2026-10-25T00:00:01.000Z"));
    fill_u.st().throw_before_note = true;
    resumed.tick(past, "wait");
    assert_eq!(fill_u.send_calls(), 2);
    assert_eq!(fill_u.sent().len(), 1);
    assert_eq!(fill_u.keys(), [key(&row, 1), key(&row, 1)]);
    assert_eq!(resumed.state(&row), "executing");
    {
        let book = resumed.book();
        let e = book.live(&row).unwrap().executing.clone().unwrap();
        assert_eq!(e.tx_hash, None);
        assert!(e.uncertain);
    }
    assert_eq!(resumed.reserved(), amt("100"));

    fill_u.set_receipt(|_, _| Receipt::Pending);
    resumed.tick(past, "recover");
    assert_eq!(fill_u.send_calls(), 3);
    assert_eq!(fill_u.sent().len(), 1);
    assert!(fill_u.keys().iter().all(|x| *x == key(&row, 1)));
    assert_eq!(resumed.state(&row), "executing");
    assert!(is_tx(
        resumed.get(&row).get("pendingFill").unwrap().get("txHash")
    ));
    assert_eq!(resumed.reserved(), amt("100"));

    fill_u.set_receipt(|_, _| Receipt::Success);
    resumed.tick(past, "read");
    assert_eq!(fill_u.send_calls(), 3);
    assert_eq!(resumed.state(&row), "filled");
    assert_eq!(resumed.reserved(), 0);
}

#[test]
fn a_sent_result_with_a_blank_hash_stays_executing_past_expiry_until_fill_read() {
    let (price, fill) = fired();
    fill.st().blank_sent_next = true;
    let h = harness(&price, &fill);
    let hash = h.create(&[("expiry", "2026-10-25T00:00:00.000Z")]);
    h.tick(now(), "blank");
    {
        let book = h.book();
        let e = book.live(&hash).unwrap().executing.clone().unwrap();
        assert!(e.uncertain);
        assert_eq!(e.tx_hash, None);
    }
    assert_eq!(h.state(&hash), "executing");
    assert_eq!(fill.sent().len(), 1);
    let past = Instant(ms("2026-10-25T00:00:01.000Z"));
    fill.st().reject_next = true;
    h.tick(past, "reject-repeat");
    assert_eq!(h.state(&hash), "executing");
    {
        let book = h.book();
        let e = book.live(&hash).unwrap().executing.clone().unwrap();
        assert_eq!(e.tx_hash, None);
        assert!(e.uncertain);
    }
    assert_eq!(h.reserved(), amt("100"));
    assert_eq!(fill.send_calls(), 2);
    assert_eq!(fill.sent().len(), 1);
    assert!(fill.keys().iter().all(|x| *x == key(&hash, 1)));

    fill.set_receipt(|_, _| Receipt::Reverted);
    h.tick(past, "read");
    assert_eq!(fill.send_calls(), 3);
    assert_eq!(fill.sent().len(), 1);
    assert!(fill.keys().iter().all(|x| *x == key(&hash, 1)));
    assert_eq!(h.state(&hash), "expired");
    assert_eq!(h.get(&hash).get("pendingFill"), Some(&Json::Null));
    assert_eq!(h.reserved(), 0);
    assert_eq!(h.reasons(&hash), ["reverted"]);
}

#[test]
fn does_not_run_a_second_tick_while_one_is_sending_and_reserves_the_pool_across_orders() {
    let (price, fill) = fired();
    fill.st().liquidity = Some(amt("100"));
    let gate = Arc::new(Gate::default());
    *fill.gate.lock().unwrap() = Some(Arc::clone(&gate));
    let h = harness(&price, &fill);
    h.create(&[]);
    h.create(&[("expiry", "2026-10-25T00:00:00.000Z")]);
    std::thread::scope(|sc| {
        let first = sc.spawn(|| run_tick(h.d(), now, "one").unwrap());
        gate.wait_entered();
        let second = sc.spawn(|| run_tick(h.d(), now, "two").unwrap());
        std::thread::sleep(Duration::from_millis(300));
        // The first tick is inside `send`: the second has not run, and nothing else was sent.
        assert!(
            !second.is_finished(),
            "a second tick ran while one was sending"
        );
        assert_eq!(fill.send_calls(), 1);
        *fill.gate.lock().unwrap() = None;
        gate.release();
        assert!(first.join().unwrap().started);
        second.join().unwrap();
    });
    assert_eq!(fill.send_calls(), 1);
    assert_eq!(fill.sent().len(), 1);
    let ids = h.book().ids();
    let reasons: Vec<String> = ids.iter().flat_map(|id| h.reasons(id)).collect();
    assert!(
        reasons.contains(&"insufficient_liquidity".to_owned()),
        "{reasons:?}"
    );
    let open: Vec<String> = ids
        .iter()
        .filter(|id| h.state(id) == "open")
        .map(|id| s(&h.get(id), "remaining"))
        .collect();
    assert_eq!(open, ["100"]);
}

#[test]
fn a_restarted_book_reads_the_stored_hash_and_does_not_send_round_1_for_size_already_filled() {
    let (price, fill) = fired();
    fill.set_quote(|amount_in| {
        if amount_in == amt("100") {
            FillQuote::Ok {
                take: amt("40"),
                out: amt("4"),
            }
        } else {
            FillQuote::Ok {
                take: amount_in,
                out: amt("6"),
            }
        }
    });
    let h = harness(&price, &fill);
    let hash = h.create(&[]);
    h.book()
        .add_attempt(&hash, "note", "predicate_false", NOW)
        .unwrap();
    h.tick(now(), "part");
    assert_eq!(s(&h.get(&hash), "remaining"), "60");
    fill.st().throw_next = true;
    fill.set_receipt(|_, _| Receipt::Pending);
    h.tick(now(), "crash");
    assert_eq!(fill.keys(), [key(&hash, 1), key(&hash, 2)]);

    let dir = h.dir.clone();
    drop(h);
    let fill2 = ScriptFill::new();
    let reads = Arc::new(Mutex::new(Vec::<String>::new()));
    let r = Arc::clone(&reads);
    fill2.set_receipt(move |_, tx| {
        r.lock().unwrap().push(tx.to_owned());
        Receipt::Success
    });
    let h2 = harness_in(dir.clone(), settings(), &price, &fill2);
    let mid = h2.get(&hash);
    assert_eq!(s(&mid, "remaining"), "60");
    assert_eq!(s(&mid, "state"), "executing");
    let pending = mid.get("pendingFill").unwrap().clone();
    assert_eq!(pending.get("round"), Some(&Json::int(2)));
    assert!(is_tx(pending.get("txHash")));
    let fills = arr(&mid, "fills");
    assert_eq!(fills.len(), 1);
    assert_eq!(s(&fills[0], "amountIn"), "40");
    assert!(h2.reasons(&hash).contains(&"predicate_false".to_owned()));
    assert!(h2.book().allows(&hash, USER));
    assert!(!h2.book().allows(&hash, STRANGER));

    h2.tick(now(), "resume");
    assert_eq!(fill2.send_calls(), 0);
    assert_eq!(*reads.lock().unwrap(), [s(&pending, "txHash")]);
    let done = h2.get(&hash);
    assert_eq!(s(&done, "remaining"), "0");
    assert_eq!(s(&done, "state"), "filled");
    let keys: Vec<String> = arr(&done, "fills").iter().map(|f| s(f, "key")).collect();
    assert_eq!(keys, [key(&hash, 1), key(&hash, 2)]);
    drop(h2);
    let orders = std::fs::read_to_string(dir.join("dex.orders.json")).unwrap_or_default();
    let journal =
        String::from_utf8_lossy(&std::fs::read(dir.join("dex.orders.journal")).unwrap_or_default())
            .into_owned();
    assert!(!orders.contains("balance") && !journal.contains("balance"));
    let attempts = std::fs::read_to_string(dir.join("dex.order_attempts.json")).unwrap();
    assert!(attempts.contains("predicate_false"));
}
