//! The keeper tick for resting price-trigger orders (`order/trigger-keeper.ts`, D-limit-dca-02, VLT-5). A stale or
//! disagreeing price does not fill. The intent is on disk before `send`. A row stays executing until `read` applies or
//! clears it; once uncertain (a stored hash, `unknown`, or `sent` with a blank hash) a throw, rejection or unwired answer
//! leaves it on the same key, and a repeat `send` only recovers that hash. One tick at a time: the tick holds the book.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::Duration;

use service_kit::money::js_trim;
use service_kit::time::{self, Instant};

use super::book::{Book, pool_key};
use super::math::{min_out_for_fill, trigger_reached};
use super::trigger::{
    Deps, FillQuote, FillSend, PriceRead, QuoteInput, Receipt, SendInput, refuse,
};
use crate::error::Refusal;

const PREDICATE_FALSE: &str = "predicate_false";
const ORACLE_STALE: &str = "oracle_stale";
const ORACLE_DISAGREE: &str = "oracle_disagree";
const INSUFFICIENT_LIQUIDITY: &str = "insufficient_liquidity";
const REVERTED: &str = "reverted";
const FEED_MARKET: &str = "feed.market";
const RAIL_CRYPTO: &str = "rail.crypto";
const ORACLE_MAX_AGE_UNSET: &str = "dex.order.oracle_max_age_unset";

/// `KeeperTickResult`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Tick {
    pub scanned: usize,
    pub started: bool,
}

/// A blank or whitespace hash was not stored. It is not evidence that send never ran.
fn stored_hash(tx: Option<&str>) -> Option<String> {
    tx.map(js_trim).filter(|t| !t.is_empty()).map(str::to_owned)
}

fn expired(expiry: &str, now: Instant) -> bool {
    time::v8_date_parse(expiry).is_some_and(|ms| ms <= now.0)
}

/// `runKeeperTick`.
pub fn run_tick(deps: &Deps, now: impl Fn() -> Instant, tick: &str) -> Result<Tick, Refusal> {
    if js_trim(tick).is_empty() {
        return refuse(
            "dex.order.tick_unset",
            "a keeper tick needs an id; none is invented",
        );
    }
    let mut book = deps
        .book
        .lock()
        .map_err(|_| Refusal::internal("the order book lock is poisoned"))?;
    if !book.begin_tick() {
        return Ok(Tick {
            scanned: 0,
            started: false,
        });
    }
    let ids = book.ids();
    let result = (|| {
        let mut sends = Vec::new();
        for id in &ids {
            let at = now();
            if prepare(&mut book, deps, tick, id, at)? {
                sends.push((id.clone(), at));
            }
        }
        for (id, at) in sends {
            broadcast(&mut book, deps, tick, &id, at)?;
        }
        Ok::<(), String>(())
    })();
    let ended = book.end_tick();
    result.and(ended).map_err(Refusal::internal)?;
    Ok(Tick {
        scanned: ids.len(),
        started: true,
    })
}

/// `prepare`: `true` when a fill intent was written and its send is queued.
fn prepare(
    book: &mut Book,
    deps: &Deps,
    tick: &str,
    hash: &str,
    now: Instant,
) -> Result<bool, String> {
    let Some(row) = book.live(hash).cloned() else {
        return Ok(false);
    };
    if row.state == "filled" || row.state == "expired" {
        return Ok(false);
    }
    if row.state == "executing" {
        reconcile(book, deps, tick, hash, now)?;
        if book
            .live(hash)
            .is_some_and(|r| r.state == "open" && expired(&r.expiry, now))
        {
            book.mark_expired(hash)?;
        }
        return Ok(false);
    }
    if expired(&row.expiry, now) {
        book.mark_expired(hash)?;
        return Ok(false);
    }
    let reason = match deps.price.read(&row.token_in, &row.token_out, now) {
        PriceRead::Unwired => FEED_MARKET,
        PriceRead::Disagree => ORACLE_DISAGREE,
        PriceRead::Stale => ORACLE_STALE,
        PriceRead::Ok { price, observed_at } => match deps.settings.oracle_max_age_ms {
            None => ORACLE_MAX_AGE_UNSET,
            Some(max_age) => match time::v8_date_parse(&observed_at) {
                Some(o) if now.0 - o >= 0 && now.0 - o <= max_age => {
                    if trigger_reached(&row.variant, price, row.trigger_price) {
                        ""
                    } else {
                        PREDICATE_FALSE
                    }
                }
                _ => ORACLE_STALE,
            },
        },
    };
    if !reason.is_empty() {
        return note(book, hash, tick, reason, now).map(|()| false);
    }
    let reserved = book.reserved(&pool_key(&row.token_in, &row.token_out));
    let quote = deps.fill.quote(&QuoteInput {
        order_hash: &row.order_hash,
        maker: &row.maker,
        token_in: &row.token_in,
        token_out: &row.token_out,
        amount_in: row.remaining,
        reserved,
    });
    let (take, out) = match quote {
        FillQuote::Unwired => return note(book, hash, tick, RAIL_CRYPTO, now).map(|()| false),
        FillQuote::InsufficientLiquidity => {
            return note(book, hash, tick, INSUFFICIENT_LIQUIDITY, now).map(|()| false);
        }
        FillQuote::Reverted => return note(book, hash, tick, REVERTED, now).map(|()| false),
        FillQuote::Ok { take, out } => (take, out),
    };
    if take <= 0 || take > row.remaining {
        return note(book, hash, tick, INSUFFICIENT_LIQUIDITY, now).map(|()| false);
    }
    let floor = min_out_for_fill(take, row.amount_in, row.min_out);
    if out < floor {
        return note(book, hash, tick, INSUFFICIENT_LIQUIDITY, now).map(|()| false);
    }
    Ok(book.begin_fill(hash, take, floor, out)?.is_some())
}

fn note(book: &mut Book, hash: &str, tick: &str, reason: &str, now: Instant) -> Result<(), String> {
    book.add_attempt(hash, tick, reason, &now.iso())
}

fn has_tx(book: &Book, hash: &str) -> bool {
    book.live(hash)
        .and_then(|r| r.executing.as_ref())
        .is_some_and(|e| e.tx_hash.is_some())
}

/// `abandonUnsent`: nothing was broadcast; clears the intent and starts no other round.
fn abandon_unsent(
    book: &mut Book,
    hash: &str,
    tick: &str,
    now: Instant,
    reason: &str,
) -> Result<(), String> {
    let Some(e) = book.live(hash).and_then(|r| r.executing.as_ref()) else {
        return Ok(());
    };
    if e.tx_hash.is_some() || e.uncertain {
        return Ok(());
    }
    book.clear_executing(hash)?;
    note(book, hash, tick, reason, now)
}

fn broadcast(
    book: &mut Book,
    deps: &Deps,
    tick: &str,
    hash: &str,
    now: Instant,
) -> Result<(), String> {
    let Some(row) = book.live(hash).cloned() else {
        return Ok(());
    };
    let Some(exec) = row.executing.clone() else {
        return Ok(());
    };
    let input = SendInput {
        key: &exec.key,
        order_hash: &row.order_hash,
        maker: &row.maker,
        token_in: &row.token_in,
        token_out: &row.token_out,
        take: exec.take,
        min_out: exec.floor,
    };
    let sent = {
        let mut note_tx = |tx: &str| book.note_tx(hash, tx);
        deps.fill.send(&input, &mut note_tx)
    };
    let sent = match sent {
        Ok(s) => s,
        Err(_) => {
            if has_tx(book, hash) {
                return Ok(());
            }
            return abandon_unsent(book, hash, tick, now, REVERTED);
        }
    };
    match sent {
        FillSend::Unknown { tx_hash } => match stored_hash(tx_hash.as_deref()) {
            Some(h) => book.note_tx(hash, &h),
            None => book.mark_uncertain(hash),
        },
        FillSend::Rejected { .. } | FillSend::Unwired if has_tx(book, hash) => {
            read_stored(book, deps, tick, hash, now)
        }
        FillSend::Unwired => abandon_unsent(book, hash, tick, now, RAIL_CRYPTO),
        FillSend::Rejected { reverted } => abandon_unsent(
            book,
            hash,
            tick,
            now,
            if reverted {
                REVERTED
            } else {
                INSUFFICIENT_LIQUIDITY
            },
        ),
        FillSend::Sent { tx_hash } => {
            if let Some(h) = stored_hash(Some(&tx_hash)) {
                book.note_tx(hash, &h)?;
            }
            if !has_tx(book, hash) {
                return book.mark_uncertain(hash);
            }
            read_stored(book, deps, tick, hash, now)
        }
    }
}

fn reconcile(
    book: &mut Book,
    deps: &Deps,
    tick: &str,
    hash: &str,
    now: Instant,
) -> Result<(), String> {
    let Some(row) = book.live(hash).cloned() else {
        return Ok(());
    };
    let Some(exec) = row.executing else {
        return Ok(());
    };
    if exec.tx_hash.is_some() {
        return read_stored(book, deps, tick, hash, now);
    }
    if expired(&row.expiry, now) && !exec.uncertain {
        book.clear_executing(hash)?;
        book.mark_expired(hash)?;
        return Ok(());
    }
    broadcast(book, deps, tick, hash, now)
}

fn read_stored(
    book: &mut Book,
    deps: &Deps,
    tick: &str,
    hash: &str,
    now: Instant,
) -> Result<(), String> {
    let Some(tx) = book
        .live(hash)
        .and_then(|r| r.executing.as_ref())
        .and_then(|e| e.tx_hash.clone())
    else {
        return Ok(());
    };
    match deps.fill.read(&tx) {
        Receipt::Pending | Receipt::Unwired => Ok(()),
        Receipt::Reverted => {
            book.clear_executing(hash)?;
            note(book, hash, tick, REVERTED, now)
        }
        Receipt::Success => book.apply_fill(hash).map(|_| ()),
    }
}

/// `startTriggerKeeper`: a tick every `interval_ms` on its own thread; blank starts none. The returned flag stops it.
pub fn start(
    deps: Arc<Deps>,
    interval_ms: Option<i64>,
    on_error: impl Fn(&Refusal) + Send + 'static,
) -> Arc<AtomicBool> {
    let stop = Arc::new(AtomicBool::new(false));
    let Some(ms) = interval_ms.and_then(|m| u64::try_from(m).ok()) else {
        return stop;
    };
    let flag = Arc::clone(&stop);
    thread::spawn(move || {
        let mut n: u64 = 0;
        loop {
            thread::sleep(Duration::from_millis(ms));
            if flag.load(Ordering::Relaxed) {
                return;
            }
            n = n.saturating_add(1);
            let tick = format!("{}:{n}", crate::now().iso());
            if let Err(e) = run_tick(&deps, crate::now, &tick) {
                on_error(&e);
            }
        }
    });
    stop
}
