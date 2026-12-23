#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    reason = "a test: a failure is the point"
)]

use crate::support;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::{Arc, Mutex};

use service_kit::edge;
use service_kit::json::{self, Json};
use service_kit::money::{Amount, parse_amount};
use service_kit::s2s_verify::BodyBind;
use service_kit::server::Request;
use service_kit::time::Instant;
use svc_bank::activity;
use svc_bank::activity::pages::{HistoryPages, Page, PageEntry, PageRequest};
use svc_bank::activity::portfolio::candles::{CloseSeries, CloseSource};
use svc_bank::activity::portfolio::history::{HistoryError, Holdings, HoldingsHistory};
use svc_bank::activity::portfolio::tickers::TickerSource;
use svc_bank::activity::portfolio::valuation::{PriceBook, TickerQuote};
use svc_bank::door::{self, BankDoor, DoorConfig, Kind, ServiceAuth};
use svc_bank::partner::TestPartner;
use svc_bank::partner::custody::{Freeze, FreezeReading};
use svc_bank::partner::router::Wiring as PartnerWiring;
use svc_bank::spaces::ports::{Ledger, LedgerAccount, LedgerBalance, Lookups, NoDirectory};
use svc_bank::spaces::shared::Terms;
use svc_bank::spaces::space::Rules;
use svc_bank::spaces::{Tables, Wiring as SpacesWiring};

use support::TestDb;

const SECRET: &str = "a-bank-portfolio-db-edge-secret-long-enough";
const INTERNAL: &str = "a-bank-portfolio-db-internal-secret-long-enough";
const ADA: &str = "11111111-1111-4111-8111-111111111111";
const BOB: &str = "22222222-2222-4222-8222-222222222222";
const DAY: i64 = 86_400_000;

fn amt(s: &str) -> Amount {
    parse_amount(s).unwrap()
}

type Leg = (String, String, String, String, &'static str, Amount, i64);
type Account = (String, String, String, String);

#[derive(Clone, Default)]
struct Book {
    balances: Arc<Mutex<BTreeMap<Account, Amount>>>,
    journal: Arc<Mutex<Vec<Leg>>>,
}

impl Ledger for Book {
    fn balance(&self, a: &LedgerAccount) -> Result<Amount, String> {
        Ok(self
            .balances
            .lock()
            .unwrap()
            .get(&(
                a.owner_type.to_owned(),
                a.owner_id.clone(),
                a.asset_id.clone(),
                a.kind.to_owned(),
            ))
            .copied()
            .unwrap_or(Amount::ZERO))
    }
    fn balances(&self, owner_type: &str, owner: &str) -> Result<Vec<LedgerBalance>, String> {
        Ok(self
            .balances
            .lock()
            .unwrap()
            .iter()
            .filter(|(k, _)| k.0 == owner_type && k.1 == owner)
            .map(|(k, v)| LedgerBalance {
                asset_id: k.2.clone(),
                kind: k.3.clone(),
                purpose: String::new(),
                amount: *v,
            })
            .collect())
    }
    fn assets(&self) -> Result<Vec<Json>, String> {
        Err("no registry".to_owned())
    }
}

impl HistoryPages for Book {
    fn page(&self, r: &PageRequest) -> Result<Page, String> {
        let mut entries: Vec<PageEntry> = self
            .journal
            .lock()
            .unwrap()
            .iter()
            .filter(|l| {
                l.1 == r.owner_type
                    && l.2 == r.owner_id
                    && r.asset_id.as_ref().is_none_or(|a| *a == l.3)
            })
            .map(|l| PageEntry {
                tx_id: l.0.clone(),
                module: "bank".to_owned(),
                reason: "bank.transfer.manual".to_owned(),
                direction: l.4.to_owned(),
                amount: l.5,
                posted_at: Instant(l.6),
                asset_id: l.3.clone(),
                entry_id: None,
                rail: None,
                product: None,
                order_id: None,
                withdrawal_id: None,
                fee: None,
            })
            .collect();
        entries.sort_by_key(|e| std::cmp::Reverse(e.posted_at.0));
        entries.truncate(r.limit);
        Ok(Page {
            entries,
            next_cursor: None,
        })
    }
}

#[derive(Clone, Default)]
struct History(Arc<Mutex<Vec<(String, String)>>>);

impl HoldingsHistory for History {
    fn holdings_history(
        &self,
        t: &str,
        id: &str,
        _: &str,
        _: i64,
    ) -> Result<Holdings, HistoryError> {
        self.0.lock().unwrap().push((t.to_owned(), id.to_owned()));
        Ok(Holdings::default())
    }
}

struct Trade;

impl TickerSource for Trade {
    fn prices(&self) -> Result<PriceBook, String> {
        let q = TickerQuote {
            last: Some(amt("60000")),
            open: Some(amt("59000")),
            window_start: None,
        };
        Ok(PriceBook {
            tickers: HashMap::from([("BTC/USDT".to_owned(), q)]),
            listed: HashSet::from(["BTC/USDT".to_owned()]),
        })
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

struct NoCandles;

impl CloseSource for NoCandles {
    fn closes(
        &self,
        _: &str,
        _: &str,
        _: Instant,
        _: Instant,
    ) -> Result<Option<CloseSeries>, String> {
        Ok(None)
    }
}

struct Bank {
    door: BankDoor,
    /// Kept so the database lives as long as the door.
    _db: TestDb,
}

fn bank(db: TestDb, book: &Book, history: &History) -> Bank {
    let env: BTreeMap<String, String> = [("APP_ENV", "test"), ("NODE_ENV", "test")]
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
    let door = BankDoor::new(DoorConfig {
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
        custody_layer: "off".to_owned(),
        cash_legs: None,
        pay_in: None,
    })
    .with_spaces(SpacesWiring {
        ledger: Box::new(book.clone()),
        directory: Box::new(NoDirectory),
        lookups: Lookups::default(),
        rules: Rules {
            space_limit: Some("10".to_owned()),
            unlock_wait_hours: None,
        },
        terms: Terms {
            invite_minutes: None,
            people_cap: None,
            card_programme: ("card-sim".to_owned(), true),
        },
        tables: Tables::default(),
    })
    .with_activity(activity::Wiring {
        entry_pages: Box::new(book.clone()),
        portfolio: activity::portfolio::Wiring {
            tickers: Box::new(Trade),
            history: Box::new(history.clone()),
            closes: Box::new(NoCandles),
        },
        ..activity::Wiring::none()
    });
    Bank { door, _db: db }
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
}

fn call(b: &Bank, user: &str, path: &str, input: &str) -> Answer {
    let kind = door::call(path).map(|c| c.kind);
    let mut headers = person(user);
    let (method, url, body) = match kind {
        Some(Kind::Query) => (
            "GET",
            if input.is_empty() {
                format!("/trpc/{path}")
            } else {
                format!("/trpc/{path}?input={}", encode(input))
            },
            String::new(),
        ),
        _ => ("POST", format!("/trpc/{path}"), input.to_owned()),
    };
    if !body.is_empty() {
        headers.push(("content-type".to_owned(), "application/json".to_owned()));
    }
    let res = b.door.handle_from(
        &Request {
            method,
            url: &url,
            headers: &headers,
            body: &body,
        },
        "req-portfolio-db",
        "127.0.0.1",
    );
    Answer(res.status, json::parse(&res.body).unwrap())
}

fn text(j: &Json, key: &str) -> String {
    match j.get(key) {
        Some(Json::String(s)) => s.clone(),
        Some(Json::Null) | None => "null".to_owned(),
        Some(other) => other.compact(),
    }
}

fn arr<'j>(j: &'j Json, key: &str) -> &'j [Json] {
    match j.get(key) {
        Some(Json::Array(a)) => a,
        other => panic!("{key} is not a list: {other:?}"),
    }
}

fn setup() -> Option<(Bank, Book, History)> {
    let db = TestDb::new_migrated()?;
    let book = Book::default();
    let history = History::default();
    Some((bank(db, &book, &history), book, history))
}

fn create(b: &Bank, user: &str, asset: &str, name: &str) -> String {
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

fn now() -> i64 {
    door::system_now().0
}

#[test]
fn reads_the_callers_main_account_and_own_named_spaces_only_archived_ones_too() {
    let Some((b, _, history)) = setup() else {
        return;
    };
    let live = create(&b, ADA, "USDT", "Live");
    let closed = create(&b, ADA, "USDT", "Closed");
    call(
        &b,
        ADA,
        "spaces.archive",
        &format!(r#"{{"spaceId":"{closed}"}}"#),
    )
    .ok();
    let bobs = create(&b, BOB, "USDT", "Bobs");
    let from = Instant(now() - 2 * DAY).iso();
    let out = call(
        &b,
        ADA,
        "portfolio.valueOverTime",
        &format!(r#"{{"from":"{from}"}}"#),
    )
    .ok();
    assert_eq!(text(&out, "interval"), "1h");
    let mut asked = history.0.lock().unwrap().clone();
    asked.sort();
    let mut want = vec![
        ("subaccount".to_owned(), closed),
        ("subaccount".to_owned(), live),
        ("user".to_owned(), ADA.to_owned()),
    ];
    want.sort();
    assert_eq!(asked, want);
    assert!(!asked.iter().any(|(_, id)| *id == bobs));
}

#[test]
fn a_partner_held_deposit_is_in_value_over_time_and_its_bridge_as_home_shows_it() {
    let Some((b, _, history)) = setup() else {
        return;
    };
    call(&b, ADA, "testPartner.set", r#"{"custody":"off"}"#).ok();
    call(
        &b,
        ADA,
        "testPartner.fund",
        r#"{"fundId":"walk-11940","assetId":"USDT","amount":"1000"}"#,
    )
    .ok();
    let from = Instant(now() - 2 * DAY).iso();
    let out = call(
        &b,
        ADA,
        "portfolio.valueOverTime",
        &format!(r#"{{"from":"{from}"}}"#),
    )
    .ok();
    let points = arr(&out, "points");
    assert_eq!(text(&points[0], "valueUsd"), "0");
    assert_eq!(text(points.last().unwrap(), "valueUsd"), "1000");
    let bridge = out.get("bridge").unwrap();
    assert_eq!(text(bridge, "openingUsd"), "0");
    assert_eq!(text(bridge, "depositsUsd"), "1000");
    assert_eq!(text(bridge, "feesUsd"), "0");
    assert_eq!(text(bridge, "closingUsd"), "1000");
    assert!(history.0.lock().unwrap().is_empty());
    let change = call(
        &b,
        ADA,
        "portfolio.holdingsChange",
        &format!(r#"{{"from":"{from}"}}"#),
    )
    .ok();
    assert!(
        change.compact().contains(r#""assetId":"USDT""#),
        "{}",
        change.compact()
    );
}
