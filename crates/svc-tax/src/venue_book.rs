//! The person's own venue accounts in their lot book (`venue-book.ts`, J-cex-spot-01 #11): each
//! account is a book of its own, built by the same lot engine from the venue's own fills and checked against the venue's
//! own balances, then listed beside the ledger book. Moves between a main account and its own sub-accounts carry the lots
//! both ways in time order (J-portfolio-04 #2). Nothing is stored and nothing is posted.

use std::collections::{BTreeSet, HashMap, HashSet};

use crate::lot_book::{
    AssembleInput, BookChoices, BookVenue, FeeMeta, Inflow, LotBook, VenueAccountRef,
    assemble_lot_book, is_par, movements_of,
};
use crate::lot_engine::{
    EngineLot, EngineRun, EngineSale, LotSource, Movement, SaleRules, Side, run_lot_engine,
};
use crate::money::{Rounding, mul_rounded, parse_amount};
use crate::own_moves::OwnMove;
use crate::ports::{
    EngineMethod, Fill, FillLeg, InflowLine, VenueAccountActivity, VenueActivity, VenueFill,
};
use crate::tax::{
    Amount, Failure, TAX_COST_BASIS_UNAVAILABLE, TAX_LOT_PICK_UNUSABLE, TAX_LOT_UNDERFLOW,
};
use crate::time::{Instant, js_date};

pub const TAX_VENUE_UNAVAILABLE: &str = "tax.venue_unavailable";
/// `VENUE_TRANSFER_IN`: the reason a venue transfer in carries into the lot book.
pub const VENUE_TRANSFER_IN: &str = "venue.transfer_in";

fn amount(text: &str) -> Result<Amount, Failure> {
    parse_amount(text).map_err(Failure::Internal)
}

/// `new Date(text)` on a venue time; an invalid one fails the read as `toISOString` does.
fn when(text: &str) -> Result<Instant, Failure> {
    js_date(crate::basis::js_trim(text))
        .ok_or_else(|| Failure::Internal("Invalid time value".to_owned()))
}

/// `venueAccountKey`.
pub fn venue_account_key(venue_id: &str, owner: &str, sub_account: Option<&str>) -> String {
    match sub_account {
        None => format!("venue:{venue_id}:{owner}"),
        Some(s) => format!("venue:{venue_id}:{owner}:{s}"),
    }
}

pub fn key_of(a: &VenueAccountActivity) -> String {
    venue_account_key(&a.venue_id, &a.owner, a.sub_account.as_deref())
}

/// `venueFillToFill`.
pub fn venue_fill_to_fill(account: &str, f: &VenueFill) -> Result<Fill, Failure> {
    let qty = amount(&f.amount)?;
    let notional = mul_rounded(amount(&f.price)?, qty, Rounding::Ceil);
    let fee = amount(&f.fee)?;
    let (got, gave) = if f.buy {
        (&f.base, &f.quote)
    } else {
        (&f.quote, &f.base)
    };
    let (got_qty, gave_qty) = if f.buy {
        (qty, amount(&f.price)?)
    } else {
        (notional, qty)
    };
    let in_got = f.fee_asset == *got;
    let in_gave = f.fee_asset == *gave;
    Ok(Fill {
        tx_id: format!("{account}:{}", f.fill_id),
        posted_at: when(&f.filled_at)?,
        received: FillLeg {
            asset_id: got.clone(),
            amount: if in_got { got_qty - fee } else { got_qty },
        },
        paid: Some(FillLeg {
            asset_id: gave.clone(),
            amount: if in_gave { gave_qty + fee } else { gave_qty },
        }),
        fee: (in_got || in_gave).then_some(fee),
        fee_asset_id: (!in_got).then(|| f.fee_asset.clone()),
    })
}

/// `venueArrivalLines`: one account's credits from outside, as arrivals (none: no `arrivals`).
pub fn venue_arrival_lines(a: &VenueAccountActivity) -> Result<Vec<InflowLine>, Failure> {
    let account = key_of(a);
    a.arrivals
        .as_deref()
        .unwrap_or(&[])
        .iter()
        .map(|x| {
            Ok(InflowLine {
                tx_id: format!("{account}:arrival:{}", x.arrival_id),
                posted_at: when(&x.arrived_at)?,
                asset_id: x.asset.clone(),
                amount: amount(&x.amount)?,
                reason: match x.kind.as_str() {
                    "deposit" => "deposit.venue".to_owned(),
                    "reward" => "venue.staking.reward".to_owned(),
                    _ => VENUE_TRANSFER_IN.to_owned(),
                },
            })
        })
        .collect()
}

/// `venueOwnMoves`: the moves between a main account and its sub-accounts, in both directions.
pub fn venue_own_moves(a: &VenueAccountActivity) -> Result<Vec<OwnMove>, Failure> {
    if a.sub_account.is_some() {
        return Ok(Vec::new());
    }
    let account = key_of(a);
    a.transfers
        .as_deref()
        .unwrap_or(&[])
        .iter()
        .map(|t| {
            let sub = venue_account_key(&a.venue_id, &a.owner, Some(&t.sub_account));
            let (from, to) = if t.into_sub_account {
                (None, Some(sub))
            } else {
                (Some(sub), None)
            };
            Ok(OwnMove {
                tx_id: format!("{account}:move:{}", t.move_id),
                posted_at: when(&t.settled_at)?,
                asset_id: t.asset.clone(),
                amount: amount(&t.amount)?,
                from,
                to,
            })
        })
        .collect()
}

/// What every venue account's book shares with the ledger book (`BookShared`).
pub struct BookShared<'a> {
    pub method: EngineMethod,
    pub rules: &'a SaleRules<'a>,
    pub preview: bool,
    pub choices: BookChoices,
    pub include_transfers: bool,
    pub now: Instant,
}

/// `VenueExtras`.
#[derive(Default)]
pub struct VenueExtras<'a> {
    pub inflows: HashMap<String, Vec<Inflow>>,
    pub override_price_per_unit: Option<&'a HashMap<String, Amount>>,
}

struct PreparedAccount {
    key: String,
    space: Option<String>,
    held: HashMap<String, Amount>,
    meta: FeeMeta,
    initial_residuals: BTreeSet<&'static str>,
}

/// Builds every account in one `(venue_id, owner)` family together in time order so moves into and back out of
/// sub-accounts carry lots both ways while each account reconciles against its own balances.
fn venue_group_books(
    group: &[&VenueAccountActivity],
    shared: &BookShared<'_>,
    extras: &VenueExtras<'_>,
) -> Result<Vec<(String, LotBook)>, Failure> {
    let mut prepared: Vec<PreparedAccount> = Vec::with_capacity(group.len());
    let mut movements: Vec<Movement> = Vec::new();
    let none: Vec<Inflow> = Vec::new();

    for activity in group {
        let key = key_of(activity);
        let space = activity.sub_account.as_ref().map(|_| key.clone());
        let mut held: HashMap<String, Amount> = HashMap::new();
        for b in &activity.balances {
            let total = amount(&b.total)?;
            if total > Amount::ZERO {
                *held.entry(b.asset.clone()).or_insert(Amount::ZERO) += total;
            }
        }
        let fills: Vec<Fill> = activity
            .fills
            .iter()
            .map(|f| venue_fill_to_fill(&key, f))
            .collect::<Result<_, _>>()?;
        let mut initial_residuals: BTreeSet<&'static str> = BTreeSet::new();
        movements.extend(movements_of(
            &fills,
            space.as_deref(),
            &mut initial_residuals,
        ));
        let meta = FeeMeta::from_fills(&fills);
        let inflows: &[Inflow] = if activity.arrivals.is_some() {
            extras.inflows.get(&key).unwrap_or(&none)
        } else {
            &[]
        };
        for inflow in inflows {
            if is_par(&inflow.asset_id) {
                continue;
            }
            movements.push(Movement {
                tx_id: inflow.tx_id.clone(),
                posted_at: inflow.posted_at,
                asset_id: inflow.asset_id.clone(),
                qty: inflow.amount,
                side: Side::Acquire {
                    cost_usd: inflow.cost_usd,
                    source: inflow.source,
                    reason: inflow.reason.clone(),
                    valued_at: inflow.valued_at.clone(),
                    space: space.clone(),
                    carried: None,
                },
            });
        }
        if activity.sub_account.is_none() {
            for mv in venue_own_moves(activity)? {
                if is_par(&mv.asset_id) {
                    continue;
                }
                movements.push(Movement {
                    tx_id: mv.tx_id,
                    posted_at: mv.posted_at,
                    asset_id: mv.asset_id,
                    qty: mv.amount,
                    side: Side::Move {
                        from: mv.from,
                        to: mv.to,
                    },
                });
            }
        }
        prepared.push(PreparedAccount {
            key,
            space,
            held,
            meta,
            initial_residuals,
        });
    }

    let transfer = |s: LotSource| s.is_transfer();
    let apart: Option<&dyn Fn(LotSource) -> bool> = if shared.include_transfers {
        None
    } else {
        Some(&transfer)
    };
    let run = run_lot_engine(
        &movements,
        shared.rules,
        extras.override_price_per_unit,
        apart,
    );

    let present_spaces: HashSet<Option<&str>> =
        prepared.iter().map(|p| p.space.as_deref()).collect();
    let unreturned_unknown = run.lots.iter().any(|l| {
        !present_spaces.contains(&l.space.as_deref())
            && l.remaining > Amount::ZERO
            && l.remaining_cost_usd.is_none()
            && (shared.include_transfers || !l.source.is_transfer())
    });
    let group_basis_unknown =
        shared.include_transfers && run.residuals.contains(&TAX_COST_BASIS_UNAVAILABLE);
    let carry_owner = prepared.iter().position(|p| p.space.is_none()).unwrap_or(0);

    let mut out = Vec::with_capacity(prepared.len());
    for (idx, mut acct) in prepared.into_iter().enumerate() {
        let lots: Vec<EngineLot> = run
            .lots
            .iter()
            .filter(|l| l.space == acct.space)
            .cloned()
            .map(|mut l| {
                l.space = None;
                l
            })
            .collect();
        let sales: Vec<EngineSale> = run
            .sales
            .iter()
            .filter(|s| s.space == acct.space)
            .cloned()
            .map(|mut s| {
                s.space = None;
                s
            })
            .collect();
        let mut acct_residuals: Vec<&'static str> = Vec::new();
        if sales.iter().any(|s| s.unmatched_qty > Amount::ZERO) {
            acct_residuals.push(TAX_LOT_UNDERFLOW);
        }
        if sales.iter().any(|s| {
            s.rule.lot_id.as_deref().is_some_and(|id| !id.is_empty()) && s.picked_lot_id.is_none()
        }) {
            acct_residuals.push(TAX_LOT_PICK_UNUSABLE);
        }
        let has_unknown_basis = lots
            .iter()
            .any(|l| l.remaining > Amount::ZERO && l.remaining_cost_usd.is_none())
            || sales
                .iter()
                .any(|s| s.matches.iter().any(|m| m.cost_usd.is_none()))
            || (idx == carry_owner && (unreturned_unknown || group_basis_unknown));
        if has_unknown_basis {
            acct_residuals.push(TAX_COST_BASIS_UNAVAILABLE);
        }
        if idx == carry_owner && unreturned_unknown && !shared.include_transfers {
            acct.initial_residuals.insert(TAX_COST_BASIS_UNAVAILABLE);
        }
        acct_residuals.sort_unstable();
        acct_residuals.dedup();
        let acct_run = EngineRun {
            lots,
            sales,
            residuals: acct_residuals,
        };
        let mut book = assemble_lot_book(
            &acct_run,
            &acct.meta,
            acct.initial_residuals,
            AssembleInput {
                held: &acct.held,
                method: shared.method,
                preview: shared.preview,
                choices: Some(shared.choices.clone()),
                truncated: false,
                outside_inflows: &[],
                now: shared.now,
                spaces: None,
                space_held: None,
                include_transfers: shared.include_transfers,
            },
        );
        for l in &mut book.lots {
            l.venue_account = Some(acct.key.clone());
        }
        for s in &mut book.sales {
            s.venue_account = Some(acct.key.clone());
        }
        book.assets.retain(|a| !is_par(&a.asset_id));
        for a in &mut book.assets {
            a.venue_account = Some(acct.key.clone());
        }
        out.push((acct.key, book));
    }
    Ok(out)
}

/// `venueBooks`: every account's book in the order the accounts came; each `(venue_id, owner)` family runs together in
/// time order so moves carry lots both ways between the main account and its sub-accounts.
pub fn venue_books(
    accounts: &[VenueAccountActivity],
    shared: &BookShared<'_>,
    extras: &VenueExtras<'_>,
) -> Result<Vec<LotBook>, Failure> {
    let mut groups: Vec<((&str, &str), Vec<&VenueAccountActivity>)> = Vec::new();
    for a in accounts {
        let family = (a.venue_id.as_str(), a.owner.as_str());
        match groups.iter_mut().find(|(k, _)| *k == family) {
            Some((_, list)) => list.push(a),
            None => groups.push((family, vec![a])),
        }
    }
    let mut built: HashMap<String, LotBook> = HashMap::new();
    for (_, group) in groups {
        for (key, book) in venue_group_books(&group, shared, extras)? {
            built.insert(key, book);
        }
    }
    accounts
        .iter()
        .map(|a| {
            built
                .get(&key_of(a))
                .cloned()
                .ok_or_else(|| Failure::Internal("a venue account's book is missing".to_owned()))
        })
        .collect()
}

/// `sumOrNull`.
fn sum_or_null(values: impl Iterator<Item = Option<Amount>>) -> Option<Amount> {
    let mut total: Amount = Amount::ZERO;
    for v in values {
        total += v?;
    }
    Some(total)
}

/// `withVenue`: the ledger book with the person's venue accounts beside it.
pub fn with_venue(
    main: LotBook,
    activity: Option<&VenueActivity>,
    shared: &BookShared<'_>,
    extras: &VenueExtras<'_>,
) -> Result<LotBook, Failure> {
    let mut books: Vec<LotBook> = Vec::new();
    let venue = match activity {
        None => BookVenue::Unwired,
        Some(VenueActivity::Off) => BookVenue::Off,
        Some(VenueActivity::Unavailable) => BookVenue::Unavailable,
        Some(VenueActivity::Read { test, accounts }) => {
            books = venue_books(accounts, shared, extras)?;
            BookVenue::Read {
                test: *test,
                accounts: accounts
                    .iter()
                    .map(|a| VenueAccountRef {
                        account: key_of(a),
                        venue_id: a.venue_id.clone(),
                        owner: a.owner.clone(),
                        sub_account: a.sub_account.clone(),
                        as_of: a.as_of.clone(),
                    })
                    .collect(),
            }
        }
    };
    let unread = venue == BookVenue::Unavailable;
    let counted = |b: &LotBook| {
        b.sales
            .iter()
            .any(|s| s.counted != crate::lot_book::Counted::None)
    };
    let all: Vec<&LotBook> = std::iter::once(&main).chain(books.iter()).collect();
    let selling: Vec<&&LotBook> = all.iter().filter(|b| counted(b)).collect();
    let realized_usd = if unread || selling.is_empty() {
        None
    } else {
        sum_or_null(selling.iter().map(|b| b.realized_usd))
    };
    let fees_usd = if unread {
        None
    } else {
        sum_or_null(all.iter().map(|b| b.fees_usd))
    };
    let mut residuals: Vec<&'static str> = all
        .iter()
        .flat_map(|b| b.residuals.iter().copied())
        .collect();
    if unread {
        residuals.push(TAX_VENUE_UNAVAILABLE);
    }
    residuals.sort_unstable();
    residuals.dedup();
    let mut out = main;
    for b in books {
        out.assets.extend(b.assets);
        out.sales.extend(b.sales);
        out.lots.extend(b.lots);
    }
    out.realized_usd = realized_usd;
    out.fees_usd = fees_usd;
    out.residuals = residuals;
    out.venue = Some(venue);
    Ok(out)
}
