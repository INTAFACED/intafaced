//! The ledger's implicit invariants, searched instead of sampled (intafaced#14463): each test below draws at least a
//! million generated cases (`LEDGER_INVARIANT_CASES` raises it) from a seeded generator, so a failure names its seed
//! and case index and replays exactly. The generator is hand-rolled (SplitMix64): the crate takes no new dependency.
//!
//! Each invariant is checked against the ledger's own code (`posting::rules`, `chain`, `reversal`,
//! `posting::recipe_door`, `service_kit::money`), its expectation computed by an independent reference written here
//! (two-limb unsigned sums, its own trim, its own lock pairing), never by calling the code under test twice.
//!
//! What is not here, and why: the Postgres half (the engine's tip lock, `ledger_posted_keys`' replay, the
//! `balance >= 0` CHECK, `reconcile_balances` over a real book). A booked post costs about a millisecond on a real
//! database, so a million of them is past this file's 60 s; `invariants_pg.rs` searches it as I12 at a case count
//! that fits CI's budget.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    clippy::cast_possible_wrap,
    reason = "a test: a failure is the point"
)]

use std::cmp::Ordering;
use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering as AtomicOrdering};

use service_kit::json::{self, Json};
use service_kit::money::{Amount, MAX_AMOUNT, Rounding, format_amount, mul_ratio, parse_amount};
use svc_ledger::chain::{HashEntry, HashTxV2, hash_tx_v2};
use svc_ledger::errors::{self, Failure};
use svc_ledger::posting::gate::Caller;
use svc_ledger::posting::recipe_door;
use svc_ledger::posting::rules::{
    self, AccountRef, Direction, Entry, PostRequest, Wide, assert_valid_post, post_fingerprint,
};
use svc_ledger::reversal::operator_reverse;

// ── The search ───────────────────────────────────────────────────────────────────────────────────────────────────

/// SplitMix64: small, fast and fully determined by its seed.
pub(crate) struct Rng(u64);

impl Rng {
    pub(crate) fn new(seed: u64) -> Rng {
        Rng(seed)
    }
    pub(crate) fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    pub(crate) fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
    pub(crate) fn chance(&mut self, percent: u64) -> bool {
        self.below(100) < percent
    }
    pub(crate) fn wide(&mut self) -> u128 {
        (u128::from(self.next()) << 64) | u128::from(self.next())
    }
    pub(crate) fn pick<'a, T>(&mut self, items: &'a [T]) -> &'a T {
        &items[self.below(items.len() as u64) as usize]
    }
    fn shuffle<T>(&mut self, items: &mut [T]) {
        for i in (1..items.len()).rev() {
            let j = self.below(i as u64 + 1) as usize;
            items.swap(i, j);
        }
    }
}

fn cases() -> u64 {
    std::env::var("LEDGER_INVARIANT_CASES")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(1_000_000)
        .max(1_000_000)
}

/// Runs `check` on `n` cases across the machine's cores. Case `i` draws from `seed ^ i * φ`, so a failure replays
/// from its seed and index alone. Returns the counters `check` bumped.
fn search<const K: usize>(
    name: &str,
    seed: u64,
    n: u64,
    check: impl Fn(u64, &mut Rng, &mut [u64; K]) -> Result<(), String> + Sync,
) -> [u64; K] {
    let threads = std::thread::available_parallelism().map_or(4, usize::from) as u64;
    let failed = AtomicBool::new(false);
    let failure: Mutex<Option<(u64, String)>> = Mutex::new(None);
    let done = AtomicU64::new(0);
    let totals: Mutex<[u64; K]> = Mutex::new([0; K]);
    let started = std::time::Instant::now();
    std::thread::scope(|s| {
        for t in 0..threads {
            let (check, failed, failure, done, totals) =
                (&check, &failed, &failure, &done, &totals);
            s.spawn(move || {
                let mut counts = [0u64; K];
                let mut i = t;
                while i < n && !failed.load(AtomicOrdering::Relaxed) {
                    let mut rng = Rng::new(seed ^ i.wrapping_mul(0x9E37_79B9_7F4A_7C15));
                    if let Err(why) = check(i, &mut rng, &mut counts) {
                        failed.store(true, AtomicOrdering::Relaxed);
                        failure.lock().unwrap().get_or_insert((i, why));
                        return;
                    }
                    done.fetch_add(1, AtomicOrdering::Relaxed);
                    i += threads;
                }
                let mut all = totals.lock().unwrap();
                for (a, c) in all.iter_mut().zip(counts) {
                    *a += c;
                }
            });
        }
    });
    if let Some((i, why)) = failure.into_inner().unwrap() {
        panic!("{name}: counterexample at seed {seed:#x} case {i}: {why}");
    }
    let ran = done.into_inner();
    assert_eq!(ran, n, "{name}: every case ran");
    let totals = totals.into_inner().unwrap();
    eprintln!(
        "{name}: {ran} cases in {:.2} s on {threads} threads; counters {totals:?}",
        started.elapsed().as_secs_f64()
    );
    totals
}

// ── An independent reference ─────────────────────────────────────────────────────────────────────────────────────

/// An unsigned sum that cannot overflow for any number of legs this file draws: `carries * 2^128 + lo`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord)]
struct Sum {
    carries: u64,
    lo: u128,
}

impl Sum {
    fn add(&mut self, x: u128) {
        let (lo, c) = self.lo.overflowing_add(x);
        self.lo = lo;
        self.carries += u64::from(c);
    }
    /// `self - o` as a signed magnitude, when it fits a `u128`.
    fn minus(self, o: Sum) -> Option<(bool, u128)> {
        let (big, small, negative) = if self >= o {
            (self, o, false)
        } else {
            (o, self, true)
        };
        let (lo, borrow) = big.lo.overflowing_sub(small.lo);
        (big.carries - small.carries - u64::from(borrow) == 0).then_some((negative, lo))
    }
}

/// The JavaScript whitespace this file's generator puts around a purpose, trimmed by the reference.
const PADS: [char; 5] = [' ', '\t', '\n', '\u{a0}', '\u{feff}'];

fn ref_trim(s: &str) -> &str {
    s.trim_matches(|c| PADS.contains(&c))
}

const LOCKS: [&str; 4] = ["hold", "escrow", "stake", "collateral"];
const HELD_NEGATIVE: [&str; 5] = [
    "venue-builder-account:",
    "partner-reserve:",
    "treasury-wallet:",
    "charge-receivable:",
    "partner-fee-receivable:",
];

fn ref_uuid(s: &str) -> bool {
    s.len() == 36
        && s.bytes().enumerate().all(|(i, c)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                c == b'-'
            } else {
                c.is_ascii_digit() || (b'a'..=b'f').contains(&c)
            }
        })
}

/// The owner spaces this file's generator draws from: a person's UUID for `user`/`subaccount`, a slug elsewhere.
fn ref_owner_ok(t: &str, id: &str) -> bool {
    if t == "user" || t == "subaccount" {
        ref_uuid(id)
    } else {
        !ref_uuid(id) && id.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
    }
}

/// What `assertValidPost` must answer, worked out here from the rules alone: `None` to accept, else the code.
fn ref_verdict(r: &PostRequest) -> Option<&'static str> {
    if r.idempotency_key.encode_utf16().count() < 8 {
        return Some(errors::INVALID_ENTRY);
    }
    if r.entries
        .iter()
        .any(|e| !ref_owner_ok(&e.account.owner_type, &e.account.owner_id))
    {
        return Some(errors::OWNER_IDENTITY_SPACE);
    }
    if r.entries.len() < 2 || r.entries.iter().any(|e| e.amount.scaled() <= 0) {
        return Some(errors::INVALID_ENTRY);
    }
    let mut per_asset: HashMap<&str, (Sum, Sum)> = HashMap::new();
    for e in &r.entries {
        let s = per_asset.entry(&e.account.asset_id).or_default();
        let x = e.amount.scaled() as u128;
        match e.direction {
            Direction::Debit => s.0.add(x),
            Direction::Credit => s.1.add(x),
        }
    }
    if per_asset.values().any(|(d, c)| d != c) {
        return Some(errors::UNBALANCED);
    }
    let mut gain: HashMap<String, Sum> = HashMap::new();
    let mut given: HashMap<String, Sum> = HashMap::new();
    for e in &r.entries {
        let a = &e.account;
        let owner = format!("{}:{}:{}", a.owner_type, a.owner_id, a.asset_id);
        let x = e.amount.scaled() as u128;
        if LOCKS.contains(&a.kind.as_str()) {
            if e.direction == Direction::Debit {
                gain.entry(owner).or_default().add(x);
            }
        } else if a.kind == "available" {
            if e.direction == Direction::Credit {
                given.entry(owner).or_default().add(x);
            }
        } else {
            return Some(errors::INVALID_ENTRY);
        }
    }
    if gain
        .iter()
        .any(|(k, g)| given.get(k).copied().unwrap_or_default() < *g)
    {
        return Some(errors::INVALID_ENTRY);
    }
    for e in &r.entries {
        let p = ref_trim(e.account.purpose.as_deref().unwrap_or(""));
        let locked = LOCKS.contains(&e.account.kind.as_str());
        if locked && (p.is_empty() || p.starts_with("legacy:")) {
            return Some(errors::INVALID_ENTRY);
        }
        if e.account.kind == "available" && !p.is_empty() {
            return Some(errors::INVALID_ENTRY);
        }
    }
    None
}

fn code_of(f: &Failure) -> String {
    match f {
        Failure::Ledger { code, .. } => code.clone(),
        other => format!("{other:?}"),
    }
}

// ── The generator ────────────────────────────────────────────────────────────────────────────────────────────────

const USERS: [&str; 3] = [
    "11111111-1111-4111-8111-111111111111",
    "22222222-2222-4222-8222-222222222222",
    "33333333-3333-4333-8333-333333333333",
];
const ASSETS: [&str; 3] = ["USDC", "BTC", "ETH"];
/// Accounts that are not a person's: fees, a module, a merchant's clearing pot, two own-funds places (held as
/// negative) and a treasury reserve whose balance may take either sign.
const PLATFORM: [(&str, &str); 6] = [
    ("house", "fees:trade"),
    ("module", "bank:ops"),
    ("module", "pay:clearing:m1"),
    ("treasury", "treasury-wallet:hot"),
    ("treasury", "charge-receivable:c1"),
    ("treasury", "reserve:main"),
];

fn amount(rng: &mut Rng) -> Amount {
    let max = MAX_AMOUNT.scaled() as u128;
    let raw = match rng.below(100) {
        0..40 => (u128::from(rng.below(1000)) + 1) * 1_000_000_000_000_000_000,
        40..65 => u128::from(rng.below(1_000_000)) + 1,
        65..85 => rng.wide() % max + 1,
        _ => max - u128::from(rng.below(1000)),
    };
    Amount::from_scaled(raw as i128)
}

fn odd_amount(rng: &mut Rng) -> Amount {
    match rng.below(100) {
        0..2 => Amount::ZERO,
        2..3 => -amount(rng),
        _ => amount(rng),
    }
}

fn purpose(rng: &mut Rng, lock: bool) -> Option<String> {
    let pad = |rng: &mut Rng, s: &str| format!("{}{s}{}", rng.pick(&PADS), rng.pick(&PADS));
    if lock {
        match rng.below(100) {
            0..45 => Some(format!("order:{}", rng.below(3))),
            45..55 => Some(pad(rng, "order:1")),
            55..65 => None,
            65..72 => Some(String::new()),
            72..80 => Some(pad(rng, "")),
            80..90 => Some("legacy:x".to_owned()),
            _ => Some(pad(rng, "legacy:y")),
        }
    } else {
        match rng.below(100) {
            0..80 => None,
            80..85 => Some(String::new()),
            85..92 => Some(pad(rng, "")),
            _ => Some("order:1".to_owned()),
        }
    }
}

fn account(rng: &mut Rng, asset: &str) -> AccountRef {
    let (owner_type, owner_id) = match rng.below(100) {
        0..45 => (
            if rng.chance(85) { "user" } else { "subaccount" }.to_owned(),
            (*rng.pick(&USERS)).to_owned(),
        ),
        45..97 => {
            let (t, id) = rng.pick(&PLATFORM);
            ((*t).to_owned(), (*id).to_owned())
        }
        97..99 => ("user".to_owned(), "fees:trade".to_owned()),
        _ => ("house".to_owned(), USERS[0].to_owned()),
    };
    let kind = match rng.below(100) {
        0..60 => "available",
        60..98 => rng.pick(&LOCKS),
        _ => "bogus",
    };
    AccountRef {
        purpose: purpose(rng, kind != "available"),
        owner_type,
        owner_id,
        asset_id: asset.to_owned(),
        kind: kind.to_owned(),
    }
}

fn leg(account: AccountRef, direction: Direction, amount: Amount) -> Entry {
    Entry {
        account,
        direction,
        amount,
    }
}

fn avail(owner_type: &str, owner_id: &str, asset: &str) -> AccountRef {
    AccountRef {
        owner_type: owner_type.to_owned(),
        owner_id: owner_id.to_owned(),
        asset_id: asset.to_owned(),
        kind: "available".to_owned(),
        purpose: None,
    }
}

fn locked(owner_type: &str, owner_id: &str, asset: &str, kind: &str, purpose: &str) -> AccountRef {
    AccountRef {
        purpose: Some(purpose.to_owned()),
        kind: kind.to_owned(),
        ..avail(owner_type, owner_id, asset)
    }
}

/// One balanced shape the recipes post: a deposit from the reserve, a transfer, a hold and its release, a fee, or a
/// lock released to another owner.
fn shape(rng: &mut Rng, out: &mut Vec<Entry>) {
    let asset = *rng.pick(&ASSETS);
    let x = amount(rng);
    let u = *rng.pick(&USERS);
    let v = *rng.pick(&USERS);
    let lock = *rng.pick(&LOCKS);
    let p = format!("order:{}", rng.below(3));
    let (a, b) = match rng.below(6) {
        0 => (
            avail("user", u, asset),
            avail("treasury", "reserve:main", asset),
        ),
        1 => (avail("user", v, asset), avail("user", u, asset)),
        2 => (locked("user", u, asset, lock, &p), avail("user", u, asset)),
        3 => (avail("user", u, asset), locked("user", u, asset, lock, &p)),
        4 => (avail("house", "fees:trade", asset), avail("user", u, asset)),
        _ => (avail("user", v, asset), locked("user", u, asset, lock, &p)),
    };
    // `a` gains (debit), `b` gives (credit).
    out.push(leg(a, Direction::Debit, x));
    out.push(leg(b, Direction::Credit, x));
}

/// A post: half built from recipe shapes, half from random legs closed per asset by one balancing leg; then shuffled
/// and, now and then, broken one way.
fn post(rng: &mut Rng) -> PostRequest {
    let mut entries = Vec::new();
    if rng.chance(50) {
        for _ in 0..=rng.below(3) {
            shape(rng, &mut entries);
        }
    } else {
        for _ in 0..=rng.below(5) {
            let asset = *rng.pick(&ASSETS);
            let d = if rng.chance(50) {
                Direction::Debit
            } else {
                Direction::Credit
            };
            entries.push(leg(account(rng, asset), d, odd_amount(rng)));
        }
        if rng.chance(85) {
            for asset in ASSETS {
                let (mut d, mut c) = (Sum::default(), Sum::default());
                for e in entries
                    .iter()
                    .filter(|e| e.account.asset_id == asset && e.amount.scaled() > 0)
                {
                    match e.direction {
                        Direction::Debit => d.add(e.amount.scaled() as u128),
                        Direction::Credit => c.add(e.amount.scaled() as u128),
                    }
                }
                if let Some((negative, gap)) = d.minus(c)
                    && gap > 0
                    && gap <= MAX_AMOUNT.scaled() as u128
                {
                    let dir = if negative {
                        Direction::Debit
                    } else {
                        Direction::Credit
                    };
                    entries.push(leg(
                        account(rng, asset),
                        dir,
                        Amount::from_scaled(gap as i128),
                    ));
                }
            }
        }
    }
    rng.shuffle(&mut entries);
    if rng.chance(3) && !entries.is_empty() {
        let i = rng.below(entries.len() as u64) as usize;
        entries[i].amount = Amount::from_scaled(
            entries[i]
                .amount
                .scaled()
                .saturating_add(1)
                .min(MAX_AMOUNT.scaled()),
        );
    }
    let idempotency_key = if rng.chance(2) {
        "short".to_owned()
    } else {
        format!("test:invariant:{}", rng.next())
    };
    PostRequest {
        idempotency_key,
        module: (*rng.pick(&["trade", "bank", "ops"])).to_owned(),
        reason: (*rng.pick(&["trade.fill", "bank.transfer", "test.move"])).to_owned(),
        entries,
        meta: None,
        correlation_id: None,
        signed_at_s: None,
    }
}

// ── 1 to 4: what a post may be ──────────────────────────────────────────────────────────────────────────────────

/// I1 to I4, each judged on every case: `assertValidPost` accepts a post exactly when it has two legs or more, every
/// amount above zero, sums to zero per asset (I1); every lock's growth is funded by the same owner's available in the
/// same post (I2); every lock pot names a claim that is not `legacy:` and no available pot names one (I3); and every
/// owner id is in its type's space (I4). A refusal carries the code of the first rule broken.
#[test]
fn every_post_the_ledger_accepts_is_balanced_paired_purposed_and_owned() {
    const ACCEPTED: usize = 0;
    const UNBALANCED: usize = 1;
    const UNFUNDED_OR_PURPOSE: usize = 2;
    const OWNER: usize = 3;
    let c = search::<4>(
        "I1-I4 assertValidPost",
        0x1463_0001,
        cases(),
        |_, rng, n| {
            let r = post(rng);
            let want = ref_verdict(&r);
            let got = assert_valid_post(&r).err().map(|f| code_of(&f));
            if want.map(str::to_owned) != got {
                return Err(format!("reference {want:?}, ledger {got:?}, post {r:?}"));
            }
            match want {
                None => n[ACCEPTED] += 1,
                Some(errors::UNBALANCED) => n[UNBALANCED] += 1,
                Some(errors::OWNER_IDENTITY_SPACE) => n[OWNER] += 1,
                Some(_) => n[UNFUNDED_OR_PURPOSE] += 1,
            }
            Ok(())
        },
    );
    // The search reaches both sides of every rule, not only the easy one.
    for (i, what) in ["accepted", "unbalanced", "invalid entry", "owner space"]
        .iter()
        .enumerate()
    {
        assert!(c[i] >= 20_000, "only {} cases were {what}", c[i]);
    }
}

// ── 5: a book never makes or loses money ─────────────────────────────────────────────────────────────────────────

/// The engine's booking loop (`posting::engine::book`), on a book held in memory: each leg's next balance is the
/// balance plus its signed delta, refused when `balanceAllowed` refuses it or it no longer fits `numeric(38,18)`; a
/// refused post leaves the book as it was.
fn book_in_memory(book: &mut HashMap<String, (AccountRef, Wide)>, r: &PostRequest) -> bool {
    let mut next: HashMap<String, (AccountRef, Wide)> = HashMap::new();
    for e in &r.entries {
        let key = e.account.key();
        let now = next
            .get(&key)
            .or_else(|| book.get(&key))
            .map_or(Wide::default(), |(_, w)| *w);
        let after = now.plus_amount(e.delta());
        if !e.account.balance_allowed(after) || after.amount().is_none() {
            return false;
        }
        next.insert(key, (e.account.clone(), after));
    }
    book.extend(next);
    true
}

/// I5: over any sequence of posts the ledger accepts, every asset's balances sum to zero (no money made or lost); no
/// account but the treasury's is ever below zero (`accounts_balance_nonneg_ck` never fires); an own-funds place or
/// receivable is never above zero. A case is one book of 500 booked posts (drawn until 500 book), so the cases count
/// booked posts.
#[test]
fn a_book_of_accepted_posts_conserves_every_asset_and_keeps_every_balance_in_its_sign() {
    const BOOKED: usize = 0;
    const REFUSED_BY_BALANCE: usize = 1;
    const POSTS: u64 = 500;
    let books = cases().div_ceil(POSTS);
    let c = search::<2>("I5 book conservation", 0x1463_0005, books, |_, rng, n| {
        let mut book: HashMap<String, (AccountRef, Wide)> = HashMap::new();
        // Each person opens with a deposit from the reserve in every asset, so most drawn posts can book.
        for u in USERS {
            for asset in ASSETS {
                let x = Amount::from_scaled(
                    (u128::from(rng.below(1_000_000_000_000)) + 1) as i128
                        * 1_000_000_000_000_000_000,
                );
                let entries = vec![
                    leg(avail("user", u, asset), Direction::Debit, x),
                    leg(
                        avail("treasury", "reserve:main", asset),
                        Direction::Credit,
                        x,
                    ),
                ];
                let opening = PostRequest {
                    idempotency_key: format!("test:opening:{u}:{asset}"),
                    module: "ledger".to_owned(),
                    reason: "deposit.credited".to_owned(),
                    entries,
                    meta: None,
                    correlation_id: None,
                    signed_at_s: None,
                };
                assert_valid_post(&opening)
                    .map_err(|f| format!("opening deposit refused: {f:?}"))?;
                assert!(
                    book_in_memory(&mut book, &opening),
                    "opening deposit refused for funds"
                );
            }
        }
        let mut booked = 0;
        for p in 0..POSTS * 40 {
            if booked == POSTS {
                break;
            }
            let r = post(rng);
            if assert_valid_post(&r).is_err() {
                continue;
            }
            if !book_in_memory(&mut book, &r) {
                n[REFUSED_BY_BALANCE] += 1;
                continue;
            }
            n[BOOKED] += 1;
            booked += 1;
            // The legs' own accounts after every booking (a sign changes only where a leg lands); the whole book,
            // every asset's sum included, after every eighth booking and the last.
            let whole = booked % 8 == 0 || booked == POSTS;
            let touched: Vec<String> = r.entries.iter().map(|e| e.account.key()).collect();
            let mut totals: HashMap<&str, Wide> = HashMap::new();
            for (k, (a, w)) in &book {
                if !whole && !touched.contains(k) {
                    continue;
                }
                let t = totals.entry(&a.asset_id).or_default();
                *t = t.plus(*w);
                let sign = w.signum();
                let held = HELD_NEGATIVE
                    .iter()
                    .any(|h| a.owner_type == "treasury" && a.owner_id.starts_with(h));
                if a.owner_type != "treasury" && sign < 0 {
                    return Err(format!(
                        "post {p}: {} is below zero at {}",
                        a.key(),
                        w.format()
                    ));
                }
                if held && sign > 0 {
                    return Err(format!(
                        "post {p}: own-funds place {} is above zero at {}",
                        a.key(),
                        w.format()
                    ));
                }
            }
            if let Some((asset, t)) = totals.iter().find(|(_, t)| whole && t.signum() != 0) {
                return Err(format!(
                    "post {p}: {asset} sums to {} after {r:?}",
                    t.format()
                ));
            }
        }
        Ok(())
    });
    assert!(c[0] >= cases(), "only {} posts were booked", c[0]);
    assert!(c[1] >= 1_000, "only {} posts were refused for funds", c[1]);
}

// ── 6: a retried post is the same post ───────────────────────────────────────────────────────────────────────────

/// I6: a transfer is idempotent by what it moves: `postFingerprint`, which a reused key is compared on, is the same for
/// the same post with its legs in any order and its purposes padded with whitespace, and differs as soon as one leg's
/// amount, direction, owner, asset, kind or purpose, or the module or the reason, differs.
#[test]
fn a_retried_post_matches_its_booking_exactly_when_it_moves_the_same_money() {
    search::<0>("I6 postFingerprint", 0x1463_0006, cases(), |_, rng, _| {
        let r = post(rng);
        if r.entries.is_empty() {
            return Ok(());
        }
        let fp = post_fingerprint(&r.module, &r.reason, &r.entries);
        let mut same = r.entries.clone();
        rng.shuffle(&mut same);
        for e in &mut same {
            if let Some(p) = &e.account.purpose
                && rng.chance(50)
            {
                e.account.purpose = Some(format!("{}{p}{}", rng.pick(&PADS), rng.pick(&PADS)));
            }
        }
        if post_fingerprint(&r.module, &r.reason, &same) != fp {
            return Err(format!("reordered legs changed the fingerprint: {r:?}"));
        }
        let mut other = r.entries.clone();
        let i = rng.below(other.len() as u64) as usize;
        let e = &mut other[i];
        let (mut module, mut reason) = (r.module.clone(), r.reason.clone());
        match rng.below(8) {
            0 => {
                let s = e.amount.scaled();
                e.amount = Amount::from_scaled(if s == MAX_AMOUNT.scaled() {
                    s - 1
                } else {
                    s + 1
                });
            }
            1 => {
                e.direction = match e.direction {
                    Direction::Debit => Direction::Credit,
                    Direction::Credit => Direction::Debit,
                }
            }
            2 => e.account.owner_id.push('x'),
            3 => e.account.asset_id.push('X'),
            4 => {
                e.account.kind = if e.account.kind == "available" {
                    "hold"
                } else {
                    "available"
                }
                .to_owned()
            }
            5 => e.account.purpose = Some(format!("{}:other", e.account.purpose())),
            6 => module.push('x'),
            _ => reason.push('x'),
        }
        if post_fingerprint(&module, &reason, &other) == fp {
            return Err(format!(
                "a different post kept the fingerprint: {r:?} vs {other:?}"
            ));
        }
        Ok(())
    });
}

// ── 7: amounts are exact ─────────────────────────────────────────────────────────────────────────────────────────

/// I7: an amount crosses the wire and back unchanged (`parseAmount(formatAmount(a)) == a` over all of
/// `numeric(38,18)`, and `formatAmount` writes no trailing zero); a decimal string parses exactly when it is a signed
/// decimal of at most 18 places inside the column, to the value its digits say; and a sum of legs (`Wide`) is exact in
/// any order, agrees with `i128` wherever that holds it, and cancels to zero against its negation.
#[test]
fn every_amount_and_every_sum_of_legs_is_exact() {
    const SCALE: u128 = 1_000_000_000_000_000_000;
    let max = MAX_AMOUNT.scaled() as u128;
    search::<0>("I7 amounts", 0x1463_0007, cases(), |_, rng, _| {
        let neg = rng.chance(50);
        let raw = match rng.below(4) {
            0 => rng.wide() % (max + 1),
            1 => u128::from(rng.next() % 1_000_000),
            2 => max - u128::from(rng.below(1000)),
            _ => u128::from(rng.below(10_000)) * 10u128.pow(rng.below(21) as u32),
        }
        .min(max);
        let a = Amount::from_scaled(if neg { -(raw as i128) } else { raw as i128 });
        let text = format_amount(a);
        if parse_amount(&text) != Ok(a) {
            return Err(format!("{} -> {text} did not come back", a.scaled()));
        }
        if text.contains('.') && (text.ends_with('0') || text.ends_with('.')) {
            return Err(format!("{text} has a trailing zero"));
        }
        // A drawn decimal string: parses exactly when the reference says it may, to the digits' value.
        // Its digits drawn freely, or a scaled value within a thousand units of the column's edge, written out.
        let (whole, frac) = if rng.chance(25) {
            let edge = max - 1000 + u128::from(rng.below(2001));
            let (w, f) = (edge / SCALE, edge % SCALE);
            let f = format!("{f:018}");
            let keep = 18 - rng.below(3) as usize * usize::from(f.ends_with("00"));
            (w.to_string(), f[..keep].to_owned())
        } else {
            let digit = |rng: &mut Rng| char::from(b'0' + rng.below(10) as u8);
            let whole_len = 1 + rng.below(22) as usize;
            let frac_len = rng.below(21) as usize;
            (
                (0..whole_len).map(|_| digit(rng)).collect::<String>(),
                (0..frac_len).map(|_| digit(rng)).collect::<String>(),
            )
        };
        let frac_len = frac.len();
        let s = format!(
            "{}{whole}{}",
            if neg { "-" } else { "" },
            if frac.is_empty() {
                String::new()
            } else {
                format!(".{frac}")
            }
        );
        let scaled_digits = format!("{whole}{frac:0<18}");
        let value = scaled_digits
            .trim_start_matches('0')
            .parse::<u128>()
            .ok()
            .or_else(|| scaled_digits.bytes().all(|b| b == b'0').then_some(0));
        let fits = frac_len <= 18 && value.is_some_and(|v| v <= max);
        match (parse_amount(&s), fits) {
            (Ok(got), true) => {
                let v = value.unwrap() as i128;
                if got.scaled() != if neg { -v } else { v } {
                    return Err(format!("{s} parsed to {}", got.scaled()));
                }
            }
            (Err(_), false) => {}
            (got, _) => return Err(format!("{s}: parsed {got:?}, reference fits={fits}")),
        }
        // Sums of legs.
        let legs: Vec<Amount> = (0..=rng.below(8))
            .map(|_| {
                let x = amount(rng);
                if rng.chance(50) { -x } else { x }
            })
            .collect();
        let sum = legs.iter().fold(Wide::default(), |w, x| w.plus_amount(*x));
        let mut shuffled = legs.clone();
        rng.shuffle(&mut shuffled);
        let again = shuffled
            .iter()
            .fold(Wide::default(), |w, x| w.plus_amount(*x));
        if sum.cmp_to(again) != Ordering::Equal || sum.format() != again.format() {
            return Err(format!(
                "order changed the sum: {} vs {}",
                sum.format(),
                again.format()
            ));
        }
        let (mut pos, mut negs) = (Sum::default(), Sum::default());
        for x in &legs {
            if x.scaled() >= 0 {
                pos.add(x.scaled() as u128)
            } else {
                negs.add(x.scaled().unsigned_abs())
            }
        }
        let want_sign = pos.cmp(&negs) as i128;
        if sum.signum() != want_sign {
            return Err(format!(
                "sign of {} is {}, reference {want_sign}",
                sum.format(),
                sum.signum()
            ));
        }
        let exact = legs
            .iter()
            .try_fold(0i128, |s, x| s.checked_add(x.scaled()));
        if let Some(e) = exact
            && (-MAX_AMOUNT.scaled()..=MAX_AMOUNT.scaled()).contains(&e)
            && sum.amount().map(Amount::scaled) != Some(e)
        {
            return Err(format!("{} is not the i128 sum {e}", sum.format()));
        }
        if let Some((n, gap)) = pos.minus(negs)
            && gap <= i128::MAX as u128
        {
            let e = if n { -(gap as i128) } else { gap as i128 };
            if sum.format() != format_amount(Amount::from_scaled(e)) {
                return Err(format!("{} is not {}", sum.format(), e));
            }
        }
        if sum.plus(sum.negated()).signum() != 0 {
            return Err(format!("{} does not cancel", sum.format()));
        }
        Ok(())
    });
}

// ── 8: fees never take more than the amount ──────────────────────────────────────────────────────────────────────

/// I8: a fee in basis points (`mul_ratio(amount, bps, 10_000, rounding)`, as the recipes take one) lies between zero
/// and the amount for any rate up to 100%; floor <= trunc <= ceil, ceil and floor differ by at most one unit, and all
/// agree when the division is exact; half-up lands on floor or ceil.
#[test]
fn a_fee_in_basis_points_never_takes_more_than_the_amount_and_rounds_one_unit_at_most() {
    search::<0>("I8 basis-point fees", 0x1463_0008, cases(), |_, rng, _| {
        let a = amount(rng);
        let bps = i128::from(match rng.below(4) {
            0 => 0,
            1 => 10_000,
            _ => rng.below(10_001) as u16,
        });
        let [floor, trunc, ceil, half] = [
            Rounding::Floor,
            Rounding::Trunc,
            Rounding::Ceil,
            Rounding::HalfUp,
        ]
        .map(|r| mul_ratio(a, bps, 10_000, r));
        let ok = Amount::ZERO <= floor
            && floor <= trunc
            && trunc <= ceil
            && ceil <= a
            && (ceil - floor).scaled() <= 1
            && (half == floor || half == ceil)
            && (bps != 10_000 || floor == a)
            && (bps != 0 || ceil == Amount::ZERO);
        // Exact division: a * bps divisible by 10,000, checked where the product fits.
        let exact = a.scaled().checked_mul(bps).is_some_and(|p| p % 10_000 == 0);
        if !ok || (exact && floor != ceil) {
            return Err(format!(
                "{} at {bps} bps: floor {floor:?} trunc {trunc:?} ceil {ceil:?} half {half:?}",
                a.scaled()
            ));
        }
        Ok(())
    });
}

// ── 9: the chain shows every change ──────────────────────────────────────────────────────────────────────────────

/// I9: the book's hash chain (`hashTxV2`) is tamper-evident: changing one entry's amount, direction, account or
/// asset, the key, the module, the reason, the meta, the instant or the previous hash changes the hash; the same
/// transaction with its meta keys in another order hashes the same.
#[test]
fn the_chain_hash_changes_with_every_field_and_only_with_one() {
    search::<0>("I9 hashTxV2", 0x1463_0009, cases(), |_, rng, _| {
        let n = 2 + rng.below(2) as usize;
        let ids: Vec<String> = (0..n)
            .map(|i| format!("acct-{}-{i}", rng.below(100)))
            .collect();
        let mut amounts: Vec<Amount> = (0..n).map(|_| amount(rng)).collect();
        let mut dirs: Vec<&str> = (0..n).map(|_| *rng.pick(&["debit", "credit"])).collect();
        let mut assets: Vec<&str> = (0..n).map(|_| *rng.pick(&ASSETS)).collect();
        let mut accts = ids.clone();
        let tx_id = format!(
            "{:08x}-0000-4000-8000-{:012x}",
            rng.next() as u32,
            rng.next() & 0xFFFF_FFFF_FFFF
        );
        let mut key = format!("test:key:{}", rng.next());
        let mut module = "trade".to_owned();
        let mut reason = "trade.fill".to_owned();
        let mut meta = vec![
            ("a".to_owned(), Json::str(format!("{}", rng.next()))),
            ("b".to_owned(), Json::int(rng.below(1000) as i64)),
            ("c".to_owned(), Json::Bool(rng.chance(50))),
        ];
        let mut at = 1_700_000_000_000 + rng.below(100_000_000_000) as i64;
        let mut prev = Some(format!("v2:{:064x}", rng.wide()));
        let hash = |accts: &[String],
                    assets: &[&str],
                    dirs: &[&str],
                    amounts: &[Amount],
                    key: &str,
                    module: &str,
                    reason: &str,
                    meta: &[(String, Json)],
                    at: i64,
                    prev: Option<&str>| {
            let entries: Vec<HashEntry<'_>> = (0..accts.len())
                .map(|i| HashEntry {
                    account_id: &accts[i],
                    asset_id: assets[i],
                    direction: dirs[i],
                    amount: amounts[i],
                })
                .collect();
            let meta = Json::Object(meta.to_vec());
            hash_tx_v2(
                &HashTxV2 {
                    id: &tx_id,
                    idempotency_key: key,
                    module,
                    reason,
                    meta: &meta,
                    posted_at_ms: at,
                    entries: &entries,
                },
                prev,
            )
            .unwrap()
        };
        let h0 = hash(
            &accts,
            &assets,
            &dirs,
            &amounts,
            &key,
            &module,
            &reason,
            &meta,
            at,
            prev.as_deref(),
        );
        let mut reordered = meta.clone();
        rng.shuffle(&mut reordered);
        if hash(
            &accts,
            &assets,
            &dirs,
            &amounts,
            &key,
            &module,
            &reason,
            &reordered,
            at,
            prev.as_deref(),
        ) != h0
        {
            return Err("meta key order changed the hash".to_owned());
        }
        let i = rng.below(n as u64) as usize;
        let what = rng.below(10);
        match what {
            0 => {
                let s = amounts[i].scaled();
                amounts[i] = Amount::from_scaled(if s > 1 { s - 1 } else { s + 1 });
            }
            1 => {
                dirs[i] = if dirs[i] == "debit" {
                    "credit"
                } else {
                    "debit"
                }
            }
            2 => accts[i].push('x'),
            3 => assets[i] = if assets[i] == "BTC" { "ETH" } else { "BTC" },
            4 => key.push('x'),
            5 => module.push('x'),
            6 => reason.push('x'),
            7 => meta[0].1 = Json::str("changed"),
            8 => at += 1,
            _ => {
                prev = if rng.chance(50) {
                    None
                } else {
                    Some(format!("v2:{:064x}", rng.wide()))
                }
            }
        }
        if hash(
            &accts,
            &assets,
            &dirs,
            &amounts,
            &key,
            &module,
            &reason,
            &meta,
            at,
            prev.as_deref(),
        ) == h0
        {
            return Err(format!("change {what} on entry {i} kept the hash"));
        }
        Ok(())
    });
}

// ── 10: a reversal undoes its original ───────────────────────────────────────────────────────────────────────────

/// I10: an operator reversal of any accepted post on INTAFACED's own accounts is a balanced post that, booked after
/// its original, returns every account to where it was; one that touches a customer's balance is refused. Counted
/// aside, not failed: how often the reversal itself breaks the lock pairing (`assertPairedLocks`), so cannot be booked.
#[test]
fn an_operator_reversal_returns_every_own_account_to_where_it_was() {
    const REVERSED: usize = 0;
    const CUSTOMER_REFUSED: usize = 1;
    const REVERSAL_REFUSED: usize = 2;
    let c = search::<3>(
        "I10 operator reversal",
        0x1463_0010,
        cases(),
        |_, rng, n| {
            let mut r = post(rng);
            // Most drawn posts touch a person; a third are moved onto platform accounts only.
            if rng.chance(66) {
                for e in &mut r.entries {
                    if e.account.is_customer_balance() {
                        let (t, id) = rng.pick(&PLATFORM[..2]);
                        e.account.owner_type = (*t).to_owned();
                        e.account.owner_id = (*id).to_owned();
                    }
                }
            }
            if assert_valid_post(&r).is_err() {
                return Ok(());
            }
            let id = "0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d";
            let rev = operator_reverse(id, &r.entries, "1", "test reversal", "case-1");
            let touches_customer = r.entries.iter().any(|e| e.account.is_customer_balance());
            let rev = match (rev, touches_customer) {
                (Err(_), true) => {
                    n[CUSTOMER_REFUSED] += 1;
                    return Ok(());
                }
                (Ok(rev), false) => rev,
                (got, _) => return Err(format!("customer={touches_customer} but {got:?}")),
            };
            if rules::assert_balanced(&rev.entries).is_err() {
                return Err(format!("reversal of {r:?} is unbalanced"));
            }
            let mut net: HashMap<String, Wide> = HashMap::new();
            for e in r.entries.iter().chain(&rev.entries) {
                let w = net.entry(e.account.key()).or_default();
                *w = w.plus_amount(e.delta());
            }
            if let Some((k, w)) = net.iter().find(|(_, w)| w.signum() != 0) {
                return Err(format!("{k} moved {} net after its reversal", w.format()));
            }
            match assert_valid_post(&rev) {
                Ok(()) => n[REVERSED] += 1,
                Err(_) => n[REVERSAL_REFUSED] += 1,
            }
            Ok(())
        },
    );
    assert!(c[0] >= 20_000 && c[1] >= 20_000, "too few of each: {c:?}");
}

// ── 11: every recipe builds a valid post ─────────────────────────────────────────────────────────────────────────

/// Every recorded recipe body some caller may post, with that caller.
fn recorded_bodies() -> Vec<(Option<Caller>, Json)> {
    const FILES: [&str; 18] = [
        include_str!("fixtures/post-recipe.golden.jsonl"),
        include_str!("fixtures/post-recipe-bank.golden.jsonl"),
        include_str!("fixtures/post-recipe-bank-2.golden.jsonl"),
        include_str!("fixtures/post-recipe-ops.golden.jsonl"),
        include_str!("fixtures/post-recipe-token.golden.jsonl"),
        include_str!("fixtures/post-recipe-campaigns.golden.jsonl"),
        include_str!("fixtures/post-recipe-p2p.golden.jsonl"),
        include_str!("fixtures/post-recipe-market.golden.jsonl"),
        include_str!("fixtures/post-recipe-trade.golden.jsonl"),
        include_str!("fixtures/post-recipe-trade-2.golden.jsonl"),
        include_str!("fixtures/post-recipe-trade-3.golden.jsonl"),
        include_str!("fixtures/post-recipe-trade-4.golden.jsonl"),
        include_str!("fixtures/post-recipe-trade-5.golden.jsonl"),
        include_str!("fixtures/post-recipe-pay.golden.jsonl"),
        include_str!("fixtures/post-recipe-pay-chargebacks.golden.jsonl"),
        include_str!("fixtures/post-recipe-pay-fx.golden.jsonl"),
        include_str!("fixtures/post-recipe-pay-2.golden.jsonl"),
        include_str!("fixtures/post-recipe-pay-3.golden.jsonl"),
    ];
    let mut out = Vec::new();
    for file in FILES {
        let mut lines = file.lines();
        let head = json::parse(lines.next().unwrap()).unwrap();
        let Some(Json::Array(callers)) = head.get("callers") else {
            panic!("no callers")
        };
        let callers: Vec<Option<Caller>> = callers
            .iter()
            .map(
                |c| match (c.get("kind"), c.get("service"), c.get("claimed")) {
                    (Some(Json::String(k)), Some(Json::String(s)), _) if k == "bound" => {
                        Some(Caller::Bound(s.clone()))
                    }
                    (Some(Json::String(k)), _, claimed) if k == "legacy" => {
                        Some(Caller::Legacy(match claimed {
                            Some(Json::String(s)) => Some(s.clone()),
                            _ => None,
                        }))
                    }
                    _ => None,
                },
            )
            .collect();
        for line in lines {
            let Json::Array(case) = json::parse(line).unwrap() else {
                panic!("a case")
            };
            let Json::String(text) = &case[0] else {
                continue;
            };
            let body = json::parse(text).unwrap();
            // The first caller the recipe builds a post for: prepare answers it, so ask prepare.
            if let Some(caller) = callers
                .iter()
                .find(|c| recipe_door::prepare(c.as_ref(), Some(&body)).is_ok())
            {
                out.push((caller.clone(), body));
            }
        }
    }
    out
}

fn is_decimal(s: &str) -> bool {
    let t = s.strip_prefix('-').unwrap_or(s);
    !t.is_empty()
        && t.split('.').count() <= 2
        && t.split('.')
            .all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
}

/// The body with its money fields redrawn: each decimal string a new amount, each small whole number a new count.
fn redraw(rng: &mut Rng, j: &Json, depth: usize) -> Json {
    match j {
        Json::String(s) if depth > 0 && is_decimal(s) && rng.chance(80) => {
            Json::str(match rng.below(10) {
                0 => "0".to_owned(),
                1 => format!("-{}", format_amount(amount(rng))),
                _ => format_amount(amount(rng)),
            })
        }
        Json::Number(n) if n.fract() == 0.0 && (0.0..=100_000.0).contains(n) && rng.chance(80) => {
            Json::int(match rng.below(4) {
                0 => 0,
                1 => 10_000,
                _ => rng.below(20_001) as i64,
            })
        }
        Json::Array(items) => {
            Json::Array(items.iter().map(|i| redraw(rng, i, depth + 1)).collect())
        }
        Json::Object(fields) => Json::Object(
            fields
                .iter()
                .map(|(k, v)| {
                    (
                        k.clone(),
                        if k == "recipe" {
                            v.clone()
                        } else {
                            redraw(rng, v, depth + 1)
                        },
                    )
                })
                .collect(),
        ),
        other => other.clone(),
    }
}

/// I11: for any inputs a recipe accepts, the post it builds passes `assertValidPost`: it is balanced, its locks are
/// paired and purposed, its owners are in their spaces. Drawn from every recorded recipe body, its amounts, counts
/// and rates redrawn.
#[test]
fn every_post_a_recipe_builds_from_inputs_it_accepts_is_a_valid_post() {
    let bodies = recorded_bodies();
    assert!(
        bodies.len() >= 300,
        "only {} recorded recipe bodies are postable",
        bodies.len()
    );
    let recipes: std::collections::BTreeSet<String> = bodies
        .iter()
        .filter_map(|(_, b)| match b.get("recipe") {
            Some(Json::String(s)) => Some(s.clone()),
            _ => None,
        })
        .collect();
    eprintln!(
        "I11: {} recorded bodies across {} of {} recipes",
        bodies.len(),
        recipes.len(),
        recipe_door::NAMES.len()
    );
    let c = search::<2>(
        "I11 recipes build valid posts",
        0x1463_0011,
        cases(),
        |_, rng, n| {
            let (caller, body) = rng.pick(&bodies);
            let drawn = redraw(rng, body, 0);
            let Ok(prepared) = recipe_door::prepare(caller.as_ref(), Some(&drawn)) else {
                n[1] += 1;
                return Ok(());
            };
            let request = rules::read_post(&prepared.post)
                .map_err(|e| format!("{e}: {}", drawn.compact()))?;
            if let Err(f) = assert_valid_post(&request) {
                return Err(format!(
                    "{} built an invalid post ({}): {}",
                    body.get("recipe").map_or(String::new(), Json::compact),
                    code_of(&f),
                    drawn.compact()
                ));
            }
            n[0] += 1;
            Ok(())
        },
    );
    assert!(c[0] >= 200_000, "only {} drawn bodies built a post", c[0]);
}

// ── 13: no own-funds recipe post is past its operator's undo ─────────────────────────────────────────────────────

/// The owners whose lock a post releases into some other owner's available balance (intafaced#14571): every lock
/// owner whose lock is credited by more than the same owner's available is debited. Reversed, such a post grows that
/// lock from another owner's money, which `assertPairedLocks` refuses, so an operator could never undo it.
fn ref_lock_released_to_another(entries: &[Entry]) -> Vec<String> {
    let mut released: HashMap<String, Sum> = HashMap::new();
    let mut taken_back: HashMap<String, Sum> = HashMap::new();
    for e in entries {
        let a = &e.account;
        let owner = format!("{}:{}:{}", a.owner_type, a.owner_id, a.asset_id);
        let x = e.amount.scaled() as u128;
        if LOCKS.contains(&a.kind.as_str()) && e.direction == Direction::Credit {
            released.entry(owner).or_default().add(x);
        } else if a.kind == "available" && e.direction == Direction::Debit {
            taken_back.entry(owner).or_default().add(x);
        }
    }
    let mut out: Vec<String> = released
        .into_iter()
        .filter(|(k, r)| taken_back.get(k).copied().unwrap_or_default() < *r)
        .map(|(k, _)| k)
        .collect();
    out.sort();
    out
}

/// I13 (intafaced#14571): for any inputs a recipe accepts, a post it builds on INTAFACED's own accounts alone (the
/// only posts an operator may reverse) never releases one owner's lock into another owner's available balance, and
/// its operator reversal is a valid post. Counted, not failed: how many posts were own-funds only, how many of those
/// moved a lock, and how many customer posts do release a lock across owners (an escrow paid out to its seller):
/// those an operator may never reverse at all, so their shape is not a stranded undo.
#[test]
fn every_own_funds_post_a_recipe_builds_can_be_reversed_by_an_operator() {
    const OWN_FUNDS: usize = 0;
    const OWN_FUNDS_WITH_LOCK: usize = 1;
    const CUSTOMER_CROSS_OWNER: usize = 2;
    let bodies = recorded_bodies();
    let c = search::<3>(
        "I13 own-funds recipe posts reverse",
        0x1463_0013,
        cases(),
        |_, rng, n| {
            let (caller, body) = rng.pick(&bodies);
            let drawn = redraw(rng, body, 0);
            let Ok(prepared) = recipe_door::prepare(caller.as_ref(), Some(&drawn)) else {
                return Ok(());
            };
            let r = rules::read_post(&prepared.post)
                .map_err(|e| format!("{e}: {}", drawn.compact()))?;
            let crossed = ref_lock_released_to_another(&r.entries);
            if r.entries.iter().any(|e| e.account.is_customer_balance()) {
                n[CUSTOMER_CROSS_OWNER] += u64::from(!crossed.is_empty());
                return Ok(());
            }
            n[OWN_FUNDS] += 1;
            if r.entries
                .iter()
                .any(|e| LOCKS.contains(&e.account.kind.as_str()))
            {
                n[OWN_FUNDS_WITH_LOCK] += 1;
            }
            let recipe = body.get("recipe").map_or(String::new(), Json::compact);
            if !crossed.is_empty() {
                return Err(format!(
                    "{recipe} releases the lock of {crossed:?} to another owner: {}",
                    drawn.compact()
                ));
            }
            let id = "0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d";
            let rev =
                operator_reverse(id, &r.entries, "1", "test reversal", "case-1").map_err(|f| {
                    format!(
                        "{recipe}: reversal refused ({}): {}",
                        code_of(&f),
                        drawn.compact()
                    )
                })?;
            assert_valid_post(&rev).map_err(|f| {
                format!(
                    "{recipe}: its reversal is not a valid post ({}): {}",
                    code_of(&f),
                    drawn.compact()
                )
            })?;
            Ok(())
        },
    );
    assert!(c[OWN_FUNDS] >= 50_000, "too few own-funds posts: {c:?}");
}
