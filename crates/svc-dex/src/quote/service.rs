//! A live quote (`quote/quote-service.ts`): every venue read at once, each book aged against one clock reading taken
//! after every read landed, stale, future-dated, unfinalised and empty books set aside with their reason, the rest
//! routed. No cache, no last-known value, no fallback venue: a route from fresh books, or a refusal with a code.

use service_kit::json::Json;
use service_kit::money::{Amount, format_amount};
use service_kit::time::Instant;

use super::venue::{Book, Kind, Unavailable, Venue, depth_timed};
use crate::honesty;
use crate::route::{self, VenueQuote};

/// `QuoteRefusedError`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Failure {
    Refused {
        code: &'static str,
        message: String,
    },
    /// A thrown `RangeError`: tRPC's internal error.
    Thrown(String),
}

struct Gone {
    venue_id: String,
    plane: &'static str,
    reason: &'static str,
    detail: String,
}

impl Gone {
    fn json(&self) -> Json {
        Json::obj([
            ("venueId", Json::str(self.venue_id.clone())),
            ("plane", Json::str(self.plane)),
            ("reason", Json::str(self.reason)),
            ("detail", Json::str(self.detail.clone())),
        ])
    }
}

struct Priced<'a> {
    venue: &'a dyn Venue,
    quote: VenueQuote,
    observed_at: Instant,
    age_ms: i64,
    latency_ms: i64,
    chain_finality: Option<&'static str>,
}

fn refusal_for(gone: &[Gone]) -> &'static str {
    let has = |r: &str| gone.iter().any(|g| g.reason == r);
    if has("no_depth") {
        "dex.quote.no_liquidity"
    } else if has("stale") || has("clock_skew") {
        "dex.quote.stale"
    } else if has("missing_finality") {
        "dex.quote.missing_finality"
    } else if has("reorg_unconfirmed") {
        "dex.quote.reorg_unconfirmed"
    } else if has("unknown") {
        "dex.quote.unknown"
    } else {
        "dex.quote.no_venue_available"
    }
}

fn describe(gone: &[Gone]) -> String {
    if gone.is_empty() {
        return "no venues were reachable".to_owned();
    }
    gone.iter()
        .map(|g| format!("{} ({}: {})", g.venue_id, g.reason, g.detail))
        .collect::<Vec<_>>()
        .join("; ")
}

/// `sweepCost`: walk one side for `qty`: (filled, cost).
fn sweep(levels: &[(Amount, Amount)], qty: Amount) -> Result<(Amount, Amount), String> {
    let mut remaining = qty;
    let mut cost: i128 = 0;
    let mut filled: i128 = 0;
    for (price, amount) in levels {
        if !remaining.is_positive() {
            break;
        }
        if !price.is_positive() || !amount.is_positive() {
            continue;
        }
        let take = if remaining < *amount {
            remaining
        } else {
            *amount
        };
        let product = service_kit::money::mul(*price, take);
        cost = cost
            .checked_add(product.scaled())
            .ok_or("amount out of range")?;
        filled = filled
            .checked_add(take.scaled())
            .ok_or("amount out of range")?;
        remaining = Amount::from_scaled(remaining.scaled() - take.scaled());
    }
    Ok((Amount::from_scaled(filled), Amount::from_scaled(cost)))
}

/// `publishedQuoteMaxAgeMs` / `publishedQuoteDepth`: only an owner value in range counts.
fn published(v: Option<i64>, lo: i64, hi: i64) -> Option<i64> {
    v.filter(|n| (lo..=hi).contains(n))
}

/// The venues a quote reads, all at once (`Promise.allSettled`): each one's book or failure, and its read time.
fn read_all<'a>(
    venues: &'a [Box<dyn Venue>],
    symbol: &str,
    depth: i64,
) -> Vec<(&'a dyn Venue, Result<Book, Unavailable>, i64)> {
    if venues.len() == 1 {
        return venues
            .iter()
            .map(|v| {
                let (book, ms) = depth_timed(v.as_ref(), symbol, depth);
                (v.as_ref(), book, ms)
            })
            .collect();
    }
    std::thread::scope(|s| {
        let handles: Vec<_> = venues
            .iter()
            .map(|v| {
                (
                    v.as_ref(),
                    s.spawn(move || depth_timed(v.as_ref(), symbol, depth)),
                )
            })
            .collect();
        handles
            .into_iter()
            .map(|(v, h)| {
                let (book, ms) = h.join().unwrap_or_else(|_| {
                    (
                        Err(Unavailable {
                            reason: "unreachable",
                            message: "venue read failed".to_owned(),
                        }),
                        0,
                    )
                });
                (v, book, ms)
            })
            .collect()
    })
}

/// `sourceQuote(deps, request)`: the quote's whole answer, or its refusal.
pub fn source_quote(
    venues: &[Box<dyn Venue>],
    max_age_ms: Option<i64>,
    depth: Option<i64>,
    now: &dyn Fn() -> Instant,
    symbol: &str,
    side: &str,
    qty: Amount,
) -> Result<Json, Failure> {
    if !qty.is_positive() {
        return Err(Failure::Thrown(
            "quote quantity must be positive".to_owned(),
        ));
    }
    let Some(depth) = published(depth, 1, i64::MAX) else {
        return Err(Failure::Refused {
            code: "dex.quote.depth_unset",
            message: "DEX_QUOTE_DEPTH is unset — owner must publish book depth. Never invent 50."
                .to_owned(),
        });
    };
    let Some(max_age) = published(max_age_ms, 100, 30_000) else {
        return Err(Failure::Refused {
            code: "dex.quote.max_age_unset",
            message:
                "QUOTE_MAX_AGE_MS is unset — owner must publish quote freshness. Never invent 2000."
                    .to_owned(),
        });
    };
    if venues.is_empty() {
        return Err(Failure::Refused {
            code: "dex.quote.no_venue_configured",
            message: "No quote venue is configured. svc-dex will not answer with a price it did not source.".to_owned(),
        });
    }

    let settled = read_all(venues, symbol, depth);
    let at = now();
    let mut gone: Vec<Gone> = Vec::new();
    let mut priced: Vec<Priced<'_>> = Vec::new();
    for (venue, result, latency_ms) in settled {
        let plane = venue.kind().plane();
        let book = match result {
            Ok(b) => b,
            Err(e) => {
                gone.push(Gone {
                    venue_id: venue.id().to_owned(),
                    plane,
                    reason: e.reason,
                    detail: e.message,
                });
                continue;
            }
        };
        let age = at.0 - book.observed_at.0;
        if age < 0 {
            gone.push(Gone {
                venue_id: venue.id().to_owned(),
                plane,
                reason: "clock_skew",
                detail: format!(
                    "book is dated {}ms in the future — a clock is wrong and the staleness ceiling cannot be trusted",
                    -age
                ),
            });
            continue;
        }
        if age > max_age {
            gone.push(Gone {
                venue_id: venue.id().to_owned(),
                plane,
                reason: "stale",
                detail: format!("book is {age}ms old, ceiling is {max_age}ms"),
            });
            continue;
        }
        if plane == "protocol" {
            match book.chain_finality {
                None | Some("unknown") => {
                    gone.push(Gone {
                        venue_id: venue.id().to_owned(),
                        plane,
                        reason: "missing_finality",
                        detail:
                            "protocol book has no finalizedHeight — inclusion is not settlement"
                                .to_owned(),
                    });
                    continue;
                }
                Some("unconfirmed") => {
                    gone.push(Gone {
                        venue_id: venue.id().to_owned(),
                        plane,
                        reason: "reorg_unconfirmed",
                        detail: "protocol book sits above finalized head — MEV/reorg can still revert it".to_owned(),
                    });
                    continue;
                }
                _ => {}
            }
        }
        let levels = if side == "buy" {
            &book.asks
        } else {
            &book.bids
        };
        let (filled, cost) = sweep(levels, qty).map_err(Failure::Thrown)?;
        if !filled.is_positive() {
            gone.push(Gone {
                venue_id: venue.id().to_owned(),
                plane,
                reason: "no_depth",
                detail: format!(
                    "nothing resting on the {} side",
                    if side == "buy" { "ask" } else { "bid" }
                ),
            });
            continue;
        }
        priced.push(Priced {
            venue,
            observed_at: book.observed_at,
            age_ms: age,
            latency_ms,
            chain_finality: book.chain_finality,
            quote: VenueQuote {
                venue: venue.id().to_owned(),
                kind: venue.kind().router_kind(),
                fillable_qty: filled,
                quote_amount: cost,
                fee_bps: venue.fee_bps(),
                settlement_cost: venue.settlement_cost(),
            },
        });
    }

    if priced.is_empty() {
        let code = refusal_for(&gone);
        return Err(Failure::Refused {
            code,
            message: format!("No venue could price {symbol}: {}", describe(&gone)),
        });
    }
    let quotes: Vec<VenueQuote> = priced.iter().map(|p| p.quote.clone()).collect();
    let plan = route::route(side, qty, &quotes).map_err(Failure::Thrown)?;
    if !plan.filled_qty.is_positive() {
        return Err(Failure::Refused {
            code: "dex.quote.no_liquidity",
            message: format!("No venue could fill any of {symbol}"),
        });
    }
    let routed: Vec<&str> = plan.legs.iter().map(|l| l.venue.as_str()).collect();
    let contributing: Vec<&Priced<'_>> = priced
        .iter()
        .filter(|p| routed.contains(&p.venue.id()))
        .collect();
    let Some(first) = contributing.first() else {
        return Err(Failure::Thrown("no contributing venue".to_owned()));
    };
    let oldest = contributing.iter().fold(
        *first,
        |worst, p| if p.age_ms > worst.age_ms { p } else { worst },
    );
    let degraded = !gone.is_empty();

    // honestyFor
    let mut planes: Vec<&str> = contributing
        .iter()
        .map(|p| p.venue.kind().plane())
        .collect();
    planes.dedup();
    planes.sort_unstable();
    planes.dedup();
    let comparable = planes.len() == 1;
    let (executable, reason) = if !comparable {
        (false, Some("incomparable_settlement"))
    } else if degraded {
        (false, Some("degraded"))
    } else if contributing.iter().any(|p| p.venue.kind().custodial()) {
        (false, Some("custodial_settlement"))
    } else if contributing
        .iter()
        .any(|p| p.venue.kind().plane() == "protocol" && p.chain_finality != Some("finalized"))
    {
        (false, Some("not_final"))
    } else {
        (true, None)
    };

    let door = honesty::Door {
        internal_book_enabled: venues.iter().any(|v| v.kind() == Kind::Internal),
        internal_book_priced: Some(priced.iter().any(|p| p.venue.kind() == Kind::Internal)),
        amm_venue_wired: venues.iter().any(|v| v.kind() == Kind::Amm),
        external_venue_wired: venues
            .iter()
            .any(|v| matches!(v.kind(), Kind::ExternalCex | Kind::Otc | Kind::Amm)),
    };

    let mut out = vec![
        ("symbol".to_owned(), Json::str(symbol)),
        ("side".to_owned(), Json::str(side)),
        (
            "route".to_owned(),
            route::present(&plan, "quote", executable),
        ),
        (
            "venues".to_owned(),
            Json::Array(
                priced
                    .iter()
                    .map(|p| {
                        let kind = p.venue.kind();
                        Json::obj([
                            ("venueId", Json::str(p.venue.id())),
                            ("venueKind", Json::str(kind.name())),
                            ("kind", Json::str(kind.router_kind())),
                            ("plane", Json::str(kind.plane())),
                            ("custodial", Json::Bool(kind.custodial())),
                            ("feeBps", Json::int(p.venue.fee_bps())),
                            (
                                "settlementCost",
                                Json::str(format_amount(p.venue.settlement_cost())),
                            ),
                            (
                                "fillableQty",
                                Json::str(format_amount(p.quote.fillable_qty)),
                            ),
                            (
                                "quoteAmount",
                                Json::str(format_amount(p.quote.quote_amount)),
                            ),
                            ("observedAt", Json::str(p.observed_at.iso())),
                            ("ageMs", Json::int(p.age_ms)),
                            ("latencyMs", Json::int(p.latency_ms)),
                        ])
                    })
                    .collect(),
            ),
        ),
        (
            "unavailable".to_owned(),
            Json::Array(gone.iter().map(Gone::json).collect()),
        ),
        (
            "venuesConfigured".to_owned(),
            Json::int(i64::try_from(venues.len()).unwrap_or(i64::MAX)),
        ),
        ("degraded".to_owned(), Json::Bool(degraded)),
        (
            "singleVenue".to_owned(),
            Json::Bool(priced.len() == 1 && venues.len() > 1),
        ),
        ("asOf".to_owned(), Json::str(oldest.observed_at.iso())),
        ("ageMs".to_owned(), Json::int(oldest.age_ms)),
        ("maxAgeMs".to_owned(), Json::int(max_age)),
        (
            "custodialLegs".to_owned(),
            Json::Bool(contributing.iter().any(|p| p.venue.kind().custodial())),
        ),
        ("executable".to_owned(), Json::Bool(executable)),
        ("comparableSettlement".to_owned(), Json::Bool(comparable)),
        (
            "nonExecutableReason".to_owned(),
            reason.map_or(Json::Null, Json::str),
        ),
    ];
    out.extend(honesty::fields(door));
    Ok(Json::Object(out))
}
