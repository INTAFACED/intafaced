#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    clippy::too_many_arguments,
    clippy::type_complexity,
    reason = "a test: a failure is the point"
)]
use std::sync::Mutex;

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::time::Instant;

use super::cursor::{self};
use super::service::*;
use crate::activity::pages::{HistoryPages, Page as LedgerPage, PageEntry, PageRequest};
use crate::partner::{Move, MovesQuery};

const SECRET: &str = "a-bank-activity-test-cursor-secret-long-enough";
const ALICE: &str = "11111111-1111-4111-8111-111111111111";
const BOB: &str = "22222222-2222-4222-8222-222222222222";
const ALICE_SPACE: &str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BOB_SPACE: &str = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

#[derive(Clone)]
struct Posted {
    owner_type: &'static str,
    owner_id: String,
    tx_id: String,
    module: String,
    reason: String,
    direction: String,
    amount: String,
    asset: String,
    seq: i64,
    at: i64,
    rail: Option<String>,
    order_id: Option<Option<String>>,
    fee: Option<Option<String>>,
    withdrawal_id: Option<String>,
    entry_id: bool,
}

const OCT13: i64 = 1_791_849_600_000;
const OCT1: i64 = 1_790_812_800_000;

fn post(
    owner: (&'static str, &str),
    tx: &str,
    reason: &str,
    direction: &str,
    amount: &str,
    asset: &str,
    module: &str,
    seq: i64,
) -> Posted {
    Posted {
        owner_type: owner.0,
        owner_id: owner.1.to_owned(),
        tx_id: tx.to_owned(),
        module: module.to_owned(),
        reason: reason.to_owned(),
        direction: direction.to_owned(),
        amount: amount.to_owned(),
        asset: asset.to_owned(),
        seq,
        at: OCT13 + seq * 1000,
        rail: None,
        order_id: None,
        fee: None,
        withdrawal_id: None,
        entry_id: false,
    }
}

fn user(id: &str) -> (&'static str, &str) {
    ("user", id)
}

fn sub(id: &str) -> (&'static str, &str) {
    ("subaccount", id)
}

struct Fake {
    rows: Mutex<Vec<Posted>>,
    entry_ids: bool,
    asked: Mutex<Vec<PageRequest>>,
}

fn fake(rows: Vec<Posted>, entry_ids: bool) -> Fake {
    Fake {
        rows: Mutex::new(rows),
        entry_ids,
        asked: Mutex::new(Vec::new()),
    }
}

fn b64(s: &str) -> String {
    URL_SAFE_NO_PAD.encode(s)
}

fn seq_of(cursor: &str) -> i64 {
    let text = String::from_utf8(cursor::b64url_lenient(cursor)).unwrap();
    text[3..].parse().unwrap()
}

impl HistoryPages for Fake {
    fn page(&self, r: &PageRequest) -> Result<LedgerPage, String> {
        self.asked.lock().unwrap().push(r.clone());
        let before = r.cursor.as_deref().map_or(i64::MAX, seq_of);
        let mut mine: Vec<Posted> = self
            .rows
            .lock()
            .unwrap()
            .iter()
            .filter(|p| p.owner_type == r.owner_type && p.owner_id == r.owner_id && p.seq < before)
            .filter(|p| r.asset_id.as_ref().is_none_or(|a| *a == p.asset))
            .cloned()
            .collect();
        mine.sort_by_key(|p| std::cmp::Reverse(p.seq));
        let page: Vec<Posted> = mine.iter().take(r.limit).cloned().collect();
        let next = (mine.len() > r.limit).then(|| b64(&format!("v2.{}", page.last().unwrap().seq)));
        Ok(LedgerPage {
            entries: page
                .into_iter()
                .map(|p| PageEntry {
                    tx_id: p.tx_id,
                    module: p.module,
                    reason: p.reason,
                    direction: p.direction,
                    amount: parse_amount(&p.amount).unwrap(),
                    posted_at: Instant(p.at),
                    asset_id: p.asset,
                    entry_id: (self.entry_ids || p.entry_id).then(|| p.seq.to_string()),
                    rail: self.entry_ids.then(|| p.rail.clone()),
                    product: None,
                    order_id: p.order_id.flatten().filter(|o| !o.is_empty()),
                    withdrawal_id: p.withdrawal_id,
                    fee: p.fee.map(|f| f.map(|f| parse_amount(&f).unwrap())),
                })
                .collect(),
            next_cursor: next,
        })
    }
}

struct Down;

impl HistoryPages for Down {
    fn page(&self, _: &PageRequest) -> Result<LedgerPage, String> {
        Err("connect ECONNREFUSED 10.0.0.7:4002".to_owned())
    }
}

struct SpaceList(Vec<SpaceRef>);

impl Spaces for SpaceList {
    fn all_named(
        &self,
        user_id: &str,
        _asset_id: Option<&str>,
    ) -> Result<Vec<SpaceRef>, FeedError> {
        Ok(self
            .0
            .iter()
            .filter(|s| s.user_id == user_id)
            .cloned()
            .collect())
    }
}

struct AnySpaces(Vec<SpaceRef>);

impl Spaces for AnySpaces {
    fn all_named(&self, _: &str, _: Option<&str>) -> Result<Vec<SpaceRef>, FeedError> {
        Ok(self.0.clone())
    }
}

fn space(id: &str, user_id: &str, name: &str) -> SpaceRef {
    SpaceRef {
        id: id.to_owned(),
        user_id: user_id.to_owned(),
        kind: "named".to_owned(),
        name: name.to_owned(),
    }
}

fn feed<'a>(pages: &'a dyn HistoryPages, spaces: &'a dyn Spaces) -> Feed<'a> {
    Feed {
        spaces,
        pages: Some(pages),
        secret: Some(SECRET),
        counterparties: None,
        facts: None,
        records: None,
        partner: None,
        pay: None,
    }
}

fn q() -> Query {
    Query::default()
}

fn lim(n: i64) -> Query {
    Query {
        limit: Some(n),
        ..Query::default()
    }
}

fn txs(items: &[Item]) -> Vec<String> {
    items.iter().map(|i| i.tx_id.clone()).collect()
}

fn drain(f: &Feed<'_>, user: &str, limit: i64) -> Vec<String> {
    let mut ids = Vec::new();
    let mut cursor: Option<String> = None;
    for _ in 0..100 {
        let page = f
            .list(
                user,
                &Query {
                    limit: Some(limit),
                    cursor: cursor.clone(),
                    ..Query::default()
                },
            )
            .unwrap();
        ids.extend(txs(&page.items));
        cursor = page.next_cursor;
        if cursor.is_none() {
            return ids;
        }
    }
    panic!("more than 100 pages");
}

fn merging_rows() -> (Vec<Posted>, Vec<String>) {
    let mut rows = Vec::new();
    let mut expected = Vec::new();
    let mut seq = 0;
    let mut next = || {
        seq += 1;
        seq
    };
    for i in 1..=13 {
        let in_space = i % 2 == 0 || i == 3;
        let tx = format!("tx-{i}");
        rows.push(if in_space {
            post(
                sub(ALICE_SPACE),
                &tx,
                "bank.transfer.manual",
                "debit",
                "1",
                "USDT",
                "bank",
                next(),
            )
        } else {
            post(
                user(ALICE),
                &tx,
                "bank.transfer.manual",
                "credit",
                "1",
                "USDT",
                "bank",
                next(),
            )
        });
        expected.insert(0, tx);
        rows.push(post(
            user(BOB),
            &format!("bob-{i}"),
            "deposit.credited",
            "debit",
            "999",
            "USDT",
            "ledger",
            next(),
        ));
        rows.push(post(
            sub(BOB_SPACE),
            &format!("bobspace-{i}"),
            "deposit.credited",
            "debit",
            "999",
            "USDT",
            "ledger",
            next(),
        ));
    }
    (rows, expected)
}

fn merging_spaces() -> SpaceList {
    SpaceList(vec![
        space(ALICE_SPACE, ALICE, "Holiday"),
        space(BOB_SPACE, BOB, "Bobs"),
    ])
}

#[test]
fn paging_with_any_limit_returns_every_entry_once_newest_first_across_the_page_boundaries() {
    let (rows, expected) = merging_rows();
    for limit in [1, 2, 3, 5, 6, 13, 50] {
        let ledger = fake(rows.clone(), false);
        let spaces = merging_spaces();
        assert_eq!(
            drain(&feed(&ledger, &spaces), ALICE, limit),
            expected,
            "limit {limit}"
        );
    }
}

#[test]
fn never_reads_another_users_space_even_if_it_exists_in_the_book() {
    let (rows, _) = merging_rows();
    let ledger = fake(rows, false);
    let spaces = SpaceList(vec![space(BOB_SPACE, BOB, "Bobs")]);
    let page = feed(&ledger, &spaces).list(ALICE, &lim(200)).unwrap();
    assert!(page.items.iter().all(|i| i.space_name.is_none()));
    let asked: Vec<String> = ledger
        .asked
        .lock()
        .unwrap()
        .iter()
        .map(|a| a.owner_id.clone())
        .collect();
    assert_eq!(asked, vec![ALICE.to_owned()]);
}

#[test]
fn refuses_to_treat_a_space_row_that_claims_another_users_id_as_alices() {
    let (rows, _) = merging_rows();
    let ledger = fake(rows, false);
    let lister = AnySpaces(vec![space(BOB_SPACE, BOB, "Bobs")]);
    feed(&ledger, &lister).list(ALICE, &lim(10)).unwrap();
    let asked: Vec<String> = ledger
        .asked
        .lock()
        .unwrap()
        .iter()
        .map(|a| a.owner_id.clone())
        .collect();
    assert_eq!(asked, vec![ALICE.to_owned()]);
}

#[test]
fn shows_a_fills_fee_as_its_own_fee_line_summing_to_the_ledgers_net_line() {
    let with = |mut p: Posted, order: Option<&str>, fee: Option<Option<&str>>| {
        p.order_id = order.map(|o| Some(o.to_owned()));
        p.fee = fee.map(|f| f.map(str::to_owned));
        p
    };
    let rows = vec![
        with(
            post(
                user(ALICE),
                "h1",
                "order.hold",
                "credit",
                "65.1",
                "USDT",
                "trade",
                1,
            ),
            Some("o-1"),
            Some(None),
        ),
        with(
            post(
                user(ALICE),
                "f1",
                "trade.fill.mm_maker",
                "debit",
                "0.000999",
                "BTC",
                "trade",
                2,
            ),
            Some("o-1"),
            Some(Some("0.000001")),
        ),
        with(
            post(
                user(ALICE),
                "f2",
                "trade.fill",
                "debit",
                "0.002",
                "BTC",
                "trade",
                3,
            ),
            Some("o-2"),
            Some(Some("0")),
        ),
        post(
            user(ALICE),
            "f3",
            "trade.fill",
            "debit",
            "0.003",
            "BTC",
            "trade",
            4,
        ),
    ];
    let ledger = fake(rows, false);
    let spaces = SpaceList(vec![]);
    let f = feed(&ledger, &spaces);
    let items = f.list(ALICE, &lim(10)).unwrap().items;
    let shape: Vec<(&str, &str, &str, &str, String, Option<String>, bool)> = items
        .iter()
        .map(|i| {
            (
                i.tx_id.as_str(),
                i.kind,
                i.direction,
                i.asset.as_str(),
                format_amount(i.amount),
                i.order_id.clone(),
                i.purchase,
            )
        })
        .collect();
    let o = |s: &str| Some(s.to_owned());
    assert_eq!(
        shape,
        vec![
            ("f3", "trade", "in", "BTC", "0.003".to_owned(), None, true),
            (
                "f2",
                "trade",
                "in",
                "BTC",
                "0.002".to_owned(),
                o("o-2"),
                true
            ),
            (
                "f1",
                "trade",
                "in",
                "BTC",
                "0.001".to_owned(),
                o("o-1"),
                true
            ),
            (
                "f1",
                "fee",
                "out",
                "BTC",
                "0.000001".to_owned(),
                o("o-1"),
                false
            ),
            (
                "h1",
                "order_hold",
                "out",
                "USDT",
                "65.1".to_owned(),
                o("o-1"),
                false
            ),
        ]
    );
    assert_eq!(items[3].id, format!("{}:fee", items[2].id));
    let again: Vec<String> = f
        .list(ALICE, &lim(10))
        .unwrap()
        .items
        .into_iter()
        .map(|i| i.id)
        .collect();
    assert_eq!(
        again,
        items.iter().map(|i| i.id.clone()).collect::<Vec<_>>()
    );
    let btc: Amount = items
        .iter()
        .filter(|i| i.asset == "BTC")
        .map(|i| {
            if i.direction == "in" {
                i.amount
            } else {
                -i.amount
            }
        })
        .sum();
    assert_eq!(btc, parse_amount("0.005999").unwrap());
}

#[test]
fn refuses_not_empty_when_the_ledger_fails() {
    let spaces = SpaceList(vec![]);
    assert_eq!(
        feed(&Down, &spaces).list(ALICE, &lim(5)),
        Err(FeedError::Unavailable)
    );
}

fn cursor_rows() -> Vec<Posted> {
    (1..=6)
        .map(|i| {
            post(
                user(ALICE),
                &format!("c-{i}"),
                "deposit.credited",
                "debit",
                "1",
                "USDT",
                "ledger",
                i,
            )
        })
        .collect()
}

#[test]
fn refuses_an_edited_cursor_a_payload_re_pointed_at_another_user_keeps_the_old_signature() {
    let ledger = fake(cursor_rows(), false);
    let spaces = SpaceList(vec![]);
    let f = feed(&ledger, &spaces);
    let c = f.list(ALICE, &lim(2)).unwrap().next_cursor.unwrap();
    let (payload, mac) = c.split_once('.').unwrap();
    let text = String::from_utf8(cursor::b64url_lenient(payload))
        .unwrap()
        .replace(ALICE, BOB);
    let edited = format!("{}.{mac}", b64(&text));
    let got = f.list(
        BOB,
        &Query {
            limit: Some(2),
            cursor: Some(edited),
            ..q()
        },
    );
    assert_eq!(got, Err(FeedError::CursorInvalid));
}

#[test]
fn refuses_alices_genuine_cursor_presented_by_bob() {
    let ledger = fake(cursor_rows(), false);
    let spaces = SpaceList(vec![]);
    let f = feed(&ledger, &spaces);
    let c = f.list(ALICE, &lim(2)).unwrap().next_cursor;
    ledger.asked.lock().unwrap().clear();
    assert_eq!(
        f.list(
            BOB,
            &Query {
                limit: Some(2),
                cursor: c,
                ..q()
            }
        ),
        Err(FeedError::CursorInvalid)
    );
    assert!(ledger.asked.lock().unwrap().is_empty());
}

#[test]
fn a_posting_between_pages_causes_no_duplicate_and_no_gap() {
    for entry_ids in [false, true] {
        let rows: Vec<Posted> = (1..=8)
            .map(|i| {
                let tx = format!("p-{i}");
                if i % 2 == 1 {
                    post(
                        user(ALICE),
                        &tx,
                        "deposit.credited",
                        "debit",
                        "1",
                        "USDT",
                        "ledger",
                        i,
                    )
                } else {
                    post(
                        sub(ALICE_SPACE),
                        &tx,
                        "bank.transfer.manual",
                        "debit",
                        "1",
                        "USDT",
                        "bank",
                        i,
                    )
                }
            })
            .collect();
        let ledger = fake(rows, entry_ids);
        let spaces = SpaceList(vec![space(ALICE_SPACE, ALICE, "Holiday")]);
        let f = feed(&ledger, &spaces);
        let p1 = f.list(ALICE, &lim(3)).unwrap();
        ledger.rows.lock().unwrap().push(post(
            user(ALICE),
            "newer",
            "deposit.credited",
            "debit",
            "5",
            "USDT",
            "ledger",
            9,
        ));
        let mut seen = txs(&p1.items);
        let mut c = p1.next_cursor;
        while let Some(cur) = c {
            let next = f
                .list(
                    ALICE,
                    &Query {
                        limit: Some(3),
                        cursor: Some(cur),
                        ..q()
                    },
                )
                .unwrap();
            seen.extend(txs(&next.items));
            c = next.next_cursor;
        }
        assert_eq!(
            seen,
            vec!["p-8", "p-7", "p-6", "p-5", "p-4", "p-3", "p-2", "p-1"],
            "entry ids {entry_ids}"
        );
    }
}

const SPACE: &str = "33333333-3333-4333-8333-333333333333";
const STRANGER_SPACE: &str = "44444444-4444-4444-8444-444444444444";

fn bpost(tx: &str, reason: &str, direction: &str, seq: i64) -> Posted {
    let mut p = post(user(ALICE), tx, reason, direction, "1", "USDT", "bank", seq);
    p.at = OCT1 + seq * 1000;
    p.entry_id = true;
    p
}

fn bowner(mut p: Posted, owner: &str) -> Posted {
    p.owner_type = "subaccount";
    p.owner_id = owner.to_owned();
    p
}

fn rent() -> AnySpaces {
    AnySpaces(vec![space(SPACE, ALICE, "Rent")])
}

fn asc(limit: i64) -> Query {
    Query {
        sort: Some("asc".into()),
        limit: Some(limit),
        ..q()
    }
}

#[test]
fn refuses_a_history_too_long_to_sort_instead_of_showing_a_short_list() {
    let long: Vec<Posted> = (1..=2050)
        .map(|i| bpost(&format!("tx-{i}"), "bank.transfer.manual", "debit", i))
        .collect();
    let spaces = rent();
    let ledger = fake(long.clone(), false);
    assert_eq!(
        feed(&ledger, &spaces).list(ALICE, &asc(5)),
        Err(FeedError::SortBounded)
    );
    let mut edge: Vec<Posted> = (0..50)
        .map(|i| {
            bpost(
                &format!("tx-old-{i}"),
                "bank.transfer.manual",
                "credit",
                i + 1,
            )
        })
        .collect();
    edge.extend((1..=2000).map(|i| {
        bpost(
            &format!("tx-in-{i}"),
            "bank.transfer.manual",
            "debit",
            i + 99,
        )
    }));
    let ledger = fake(edge, false);
    let exact = feed(&ledger, &spaces)
        .list(
            ALICE,
            &Query {
                direction: Some("in".into()),
                ..asc(5)
            },
        )
        .unwrap();
    assert_eq!(exact.items[0].tx_id, "tx-in-1");
    let ledger = fake(long, false);
    let from = Instant(OCT1 + 33 * 60_000).iso();
    let page = feed(&ledger, &spaces)
        .list(
            ALICE,
            &Query {
                from: Some(from),
                ..asc(5)
            },
        )
        .unwrap();
    assert_eq!(page.items[0].tx_id, "tx-1980");
}

fn account_rows() -> Vec<Posted> {
    vec![
        bpost("tx-main", "bank.transfer.manual", "debit", 1),
        bowner(
            bpost("tx-space-1", "bank.transfer.manual", "debit", 2),
            SPACE,
        ),
        bowner(
            bpost("tx-space-2", "bank.transfer.manual", "credit", 3),
            SPACE,
        ),
    ]
}

fn account(a: &str) -> Query {
    Query {
        account_id: Some(a.to_owned()),
        ..q()
    }
}

#[test]
fn refuses_a_space_that_is_not_the_customers_and_never_reads_it() {
    let ledger = fake(account_rows(), false);
    let spaces = rent();
    assert_eq!(
        feed(&ledger, &spaces).list(ALICE, &account(STRANGER_SPACE)),
        Err(FeedError::AccountUnknown)
    );
    assert!(ledger.asked.lock().unwrap().is_empty());
}

fn addr(a: &str) -> Query {
    Query {
        address: Some(a.to_owned()),
        ..q()
    }
}

struct Book(Vec<Move>);

impl PartnerBook for Book {
    fn holds(&self, _: &str) -> bool {
        true
    }
    fn moves(&self, user_id: &str, q: &MovesQuery) -> Result<Vec<Move>, FeedError> {
        let mine: Vec<&Move> = self
            .0
            .iter()
            .rev()
            .filter(|m| m.from.user_id == user_id || m.to.user_id == user_id)
            .collect();
        let start = q.before.as_ref().map_or(0, |b| {
            mine.iter()
                .position(|m| &m.id == b)
                .map_or(mine.len(), |p| p + 1)
        });
        Ok(mine
            .into_iter()
            .skip(start)
            .take(q.limit)
            .cloned()
            .collect())
    }
}

fn mv(
    id: &str,
    from: (&str, Option<&str>),
    to: (&str, Option<&str>),
    amount: &str,
    at: i64,
) -> Move {
    let acct = |(u, s): (&str, Option<&str>)| crate::partner::AccountRef {
        user_id: u.to_owned(),
        asset_id: "EUR".to_owned(),
        space_id: s.map(str::to_owned),
    };
    Move {
        id: id.to_owned(),
        key: id.to_owned(),
        from: acct(from),
        to: acct(to),
        amount: parse_amount(amount).unwrap(),
        moved_at: Instant(OCT1 + at),
        label: crate::partner::label(),
        payees: None,
        sent_to: None,
    }
}

#[test]
fn the_partners_history_is_its_own_record_whole_moves_per_page_and_refuses_what_it_cannot_filter() {
    let book = Book(vec![
        mv(
            "move-1",
            (crate::partner::PAY_INS_OWNER, None),
            (ALICE, None),
            "100",
            1,
        ),
        mv("move-2", (ALICE, None), (ALICE, Some(SPACE)), "40", 2),
        mv("move-3", (ALICE, None), (BOB, None), "5", 3),
    ]);
    let spaces = rent();
    let f = Feed {
        partner: Some(&book),
        ..feed(&Down, &spaces)
    };
    let page = f.list(ALICE, &q()).unwrap();
    let shape: Vec<(&str, &str, &str, Option<String>)> = page
        .items
        .iter()
        .map(|i| (i.id.as_str(), i.kind, i.direction, i.space_name.clone()))
        .collect();
    assert_eq!(
        shape,
        vec![
            ("move-3.out", "transfer_out", "out", None),
            ("move-2.out", "space_move", "out", None),
            ("move-2.in", "space_move", "in", Some("Rent".to_owned())),
            ("move-1.in", "deposit", "in", None),
        ]
    );
    assert!(
        page.items
            .iter()
            .all(|i| i.held_at.as_deref() == Some(crate::partner::label()))
    );
    let one = f
        .list(
            ALICE,
            &Query {
                limit: Some(2),
                ..q()
            },
        )
        .unwrap();
    assert_eq!(one.items.len(), 1);
    assert_eq!(one.next_cursor.as_deref(), Some("move-3"));
    let two = f
        .list(
            ALICE,
            &Query {
                limit: Some(1),
                cursor: one.next_cursor,
                ..q()
            },
        )
        .unwrap();
    assert_eq!(
        two.items.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(),
        vec!["move-2.out", "move-2.in"]
    );
    for (x, code) in [
        (asc(5), "bank.partner_history_filter_unsupported"),
        (addr("0x12"), "bank.partner_history_filter_unsupported"),
        (
            Query {
                has_note: Some(true),
                ..q()
            },
            "bank.partner_history_filter_unsupported",
        ),
    ] {
        match f.list(ALICE, &x) {
            Err(FeedError::Bank(b)) => assert_eq!(b.row.code, code),
            other => panic!("{other:?}"),
        }
    }
    assert_eq!(
        f.list(
            ALICE,
            &Query {
                tax_year: Some(2026),
                ..asc(5)
            }
        ),
        Err(FeedError::TaxYearUnset)
    );
    assert_eq!(
        f.list(
            ALICE,
            &Query {
                cursor: Some("not a cursor".into()),
                ..q()
            }
        ),
        Err(FeedError::CursorInvalid)
    );
    let found = f.get(ALICE, "move-2.in").unwrap();
    assert_eq!(found.item.id, "move-2.in");
    assert_eq!(found.lines.len(), 2);
    assert_eq!(f.get(ALICE, "move-9.in"), Err(FeedError::NotFound));
}

struct DownBook(Book);

impl PartnerBook for DownBook {
    fn holds(&self, user_id: &str) -> bool {
        self.0.holds(user_id)
    }
    fn moves(&self, user_id: &str, q: &MovesQuery) -> Result<Vec<Move>, FeedError> {
        self.0.moves(user_id, q)
    }
    fn down(&self, _: &str) -> bool {
        true
    }
}

#[test]
fn a_partner_down_for_the_person_fails_their_history_rather_than_ending_it_short() {
    let one = || {
        Book(vec![mv(
            "move-1",
            (crate::partner::PAY_INS_OWNER, None),
            (ALICE, None),
            "100",
            1,
        )])
    };
    let spaces = rent();
    let down = DownBook(one());
    let up = one();
    let downed = Feed {
        partner: Some(&down),
        ..feed(&Down, &spaces)
    };
    assert_eq!(downed.list(ALICE, &q()), Err(FeedError::Unavailable));
    let healthy = Feed {
        partner: Some(&up),
        ..feed(&Down, &spaces)
    };
    assert_eq!(healthy.list(ALICE, &q()).unwrap().items.len(), 1);
}
