//! The book's durable form (#11465): every field the book holds, the layer rows the TypeScript kept outside its
//! `toState` included, so a book restored from a snapshot is the book that wrote it. Each struct is taken apart field by
//! field: a field added to one fails to build here until the snapshot writes it.

use std::collections::{HashMap, HashSet};

use service_kit::json::Json;
use service_kit::money::Amount;

use super::{
    LastMove, OrderBook, PriceLevel, RestingOrder, Slot, StateError, StopOrder, combo, option,
};
use crate::book::durable::{self, D};
use crate::book::triggers::TriggerState;
use crate::book::types::{OrderType, Side, SurveillanceCase, Tif, TriggerBy, TriggerRole};
use crate::journal::replay::js_sort_cmp;

fn bad(what: &str) -> StateError {
    StateError(format!("snapshot: {what}"))
}

fn side_of(d: D<'_>) -> Result<Side, StateError> {
    Side::parse(&d.text()?).ok_or_else(|| bad("a side"))
}

fn sorted<'a, V>(map: impl IntoIterator<Item = (&'a String, V)>) -> Vec<(&'a String, V)> {
    let mut rows: Vec<(&String, V)> = map.into_iter().collect();
    rows.sort_by(|(a, _), (b, _)| js_sort_cmp(a, b));
    rows
}

fn ids(set: &HashSet<String>) -> Json {
    let mut rows: Vec<&String> = set.iter().collect();
    rows.sort_by(|a, b| js_sort_cmp(a, b));
    durable::list(rows, |id| durable::text(id))
}

fn ids_of(d: D<'_>) -> Result<HashSet<String>, StateError> {
    d.items()?.into_iter().map(D::text).collect()
}

fn amounts(map: &HashMap<String, Amount>) -> Json {
    durable::list(sorted(map), |(id, a)| {
        durable::pair(durable::text(id), durable::amt(*a))
    })
}

fn amounts_of(d: D<'_>) -> Result<HashMap<String, Amount>, StateError> {
    d.items()?
        .into_iter()
        .map(|row| {
            let (id, a) = row.pair()?;
            Ok((id.text()?, a.amt()?))
        })
        .collect()
}

fn resting(o: &RestingOrder) -> Json {
    let RestingOrder {
        order_id,
        account_id,
        side,
        price,
        remaining,
        sequence,
        version,
        oco_sibling_id,
        expire_at,
        session_id,
        reduce_only,
        post_only,
        display_peak,
        display_remaining,
        min_qty,
        aon,
    } = o;
    Json::obj([
        ("orderId", durable::text(order_id)),
        ("accountId", durable::text(account_id)),
        ("side", durable::text(side.as_str())),
        ("price", durable::amt(*price)),
        ("remaining", durable::amt(*remaining)),
        ("sequence", durable::num(*sequence)),
        ("version", durable::num(*version)),
        ("ocoSiblingId", durable::opt_text(oco_sibling_id.as_ref())),
        ("expireAt", durable::opt_text(expire_at.as_ref())),
        ("sessionId", durable::opt_text(session_id.as_ref())),
        ("reduceOnly", Json::Bool(*reduce_only)),
        ("postOnly", Json::Bool(*post_only)),
        ("displayPeak", durable::opt_amt(*display_peak)),
        ("displayRemaining", durable::opt_amt(*display_remaining)),
        ("minQty", durable::opt_amt(*min_qty)),
        ("aon", Json::Bool(*aon)),
    ])
}

fn resting_of(d: D<'_>) -> Result<RestingOrder, StateError> {
    Ok(RestingOrder {
        order_id: d.at("orderId")?.text()?,
        account_id: d.at("accountId")?.text()?,
        side: side_of(d.at("side")?)?,
        price: d.at("price")?.amt()?,
        remaining: d.at("remaining")?.amt()?,
        sequence: d.at("sequence")?.num()?,
        version: d.at("version")?.num()?,
        oco_sibling_id: d.at("ocoSiblingId")?.opt_text()?,
        expire_at: d.at("expireAt")?.opt_text()?,
        session_id: d.at("sessionId")?.opt_text()?,
        reduce_only: d.at("reduceOnly")?.flag()?,
        post_only: d.at("postOnly")?.flag()?,
        display_peak: d.at("displayPeak")?.opt_amt()?,
        display_remaining: d.at("displayRemaining")?.opt_amt()?,
        min_qty: d.at("minQty")?.opt_amt()?,
        aon: d.at("aon")?.flag()?,
    })
}

fn levels(levels: &[PriceLevel]) -> Json {
    durable::list(levels, |l| {
        let PriceLevel { price, orders } = l;
        durable::pair(durable::amt(*price), durable::list(orders, resting))
    })
}

fn levels_of(d: D<'_>) -> Result<Vec<PriceLevel>, StateError> {
    d.items()?
        .into_iter()
        .map(|l| {
            let (price, orders) = l.pair()?;
            Ok(PriceLevel {
                price: price.amt()?,
                orders: orders
                    .items()?
                    .into_iter()
                    .map(resting_of)
                    .collect::<Result<_, StateError>>()?,
            })
        })
        .collect()
}

fn stop(s: &StopOrder) -> Json {
    let StopOrder {
        order_id,
        account_id,
        order_type,
        side,
        qty,
        price,
        stop_price,
        tif,
        sequence,
        version,
        oco_sibling_id,
        expire_at,
        session_id,
        reduce_only,
        trigger_by,
        trigger_role,
        min_qty,
        aon,
        trail,
        peak,
    } = s;
    Json::obj([
        ("orderId", durable::text(order_id)),
        ("accountId", durable::text(account_id)),
        ("type", durable::text(order_type.as_str())),
        ("side", durable::text(side.as_str())),
        ("qty", durable::amt(*qty)),
        ("price", durable::opt_amt(*price)),
        ("stopPrice", durable::amt(*stop_price)),
        ("tif", durable::text(tif.as_str())),
        ("sequence", durable::num(*sequence)),
        ("version", durable::num(*version)),
        ("ocoSiblingId", durable::opt_text(oco_sibling_id.as_ref())),
        ("expireAt", durable::opt_text(expire_at.as_ref())),
        ("sessionId", durable::opt_text(session_id.as_ref())),
        ("reduceOnly", Json::Bool(*reduce_only)),
        ("triggerBy", durable::text(trigger_by.as_str())),
        ("triggerRole", durable::text(trigger_role.as_str())),
        ("minQty", durable::opt_amt(*min_qty)),
        ("aon", Json::Bool(*aon)),
        ("trail", durable::opt_amt(*trail)),
        ("peak", durable::opt_amt(*peak)),
    ])
}

fn stop_of(d: D<'_>) -> Result<StopOrder, StateError> {
    Ok(StopOrder {
        order_id: d.at("orderId")?.text()?,
        account_id: d.at("accountId")?.text()?,
        order_type: OrderType::parse(&d.at("type")?.text()?).ok_or_else(|| bad("a stop type"))?,
        side: side_of(d.at("side")?)?,
        qty: d.at("qty")?.amt()?,
        price: d.at("price")?.opt_amt()?,
        stop_price: d.at("stopPrice")?.amt()?,
        tif: Tif::parse(&d.at("tif")?.text()?).ok_or_else(|| bad("a stop tif"))?,
        sequence: d.at("sequence")?.num()?,
        version: d.at("version")?.num()?,
        oco_sibling_id: d.at("ocoSiblingId")?.opt_text()?,
        expire_at: d.at("expireAt")?.opt_text()?,
        session_id: d.at("sessionId")?.opt_text()?,
        reduce_only: d.at("reduceOnly")?.flag()?,
        trigger_by: match d.at("triggerBy")?.text()?.as_str() {
            "last" => TriggerBy::Last,
            "mark" => TriggerBy::Mark,
            "index" => TriggerBy::Index,
            _ => return Err(bad("a stop's trigger price")),
        },
        trigger_role: match d.at("triggerRole")?.text()?.as_str() {
            "legacy" => TriggerRole::Legacy,
            "take_profit" => TriggerRole::TakeProfit,
            "stop_loss" => TriggerRole::StopLoss,
            _ => return Err(bad("a stop's role")),
        },
        min_qty: d.at("minQty")?.opt_amt()?,
        aon: d.at("aon")?.flag()?,
        trail: d.at("trail")?.opt_amt()?,
        peak: d.at("peak")?.opt_amt()?,
    })
}

impl OrderBook {
    /// The whole book as a durable snapshot holds it.
    pub fn to_durable(&self) -> Json {
        let OrderBook {
            market_id,
            sequence,
            bids,
            asks,
            stops,
            index,
            puts,
            accepted_ids,
            oco_members,
            last_trade_price,
            previous_trade_price,
            last_move,
            moves,
            mark_price,
            index_price,
            futures_positions,
            positions,
            surveillance_cases,
            option,
            combo,
            spread_mark,
            triggers,
        } = self;
        Json::Object(
            [
                ("marketId", durable::text(market_id)),
                ("sequence", durable::num(*sequence)),
                ("bids", levels(bids)),
                ("asks", levels(asks)),
                ("stops", durable::list(stops, stop)),
                (
                    "index",
                    durable::list(sorted(index), |(id, slot)| {
                        let Slot { side, price, put } = slot;
                        durable::pair(
                            durable::text(id),
                            Json::obj([
                                ("side", durable::text(side.as_str())),
                                ("price", durable::amt(*price)),
                                ("put", durable::num(*put)),
                            ]),
                        )
                    }),
                ),
                ("puts", durable::num(*puts)),
                ("acceptedIds", ids(accepted_ids)),
                ("ocoMembers", ids(oco_members)),
                ("lastTradePrice", durable::opt_amt(*last_trade_price)),
                (
                    "previousTradePrice",
                    durable::opt_amt(*previous_trade_price),
                ),
                (
                    "lastMove",
                    last_move.as_ref().map_or(Json::Null, |m| {
                        let LastMove { previous, next, id } = m;
                        Json::obj([
                            ("previous", durable::opt_amt(*previous)),
                            ("next", durable::amt(*next)),
                            ("id", durable::num(*id)),
                        ])
                    }),
                ),
                ("moves", durable::num(*moves)),
                ("markPrice", durable::opt_amt(*mark_price)),
                ("indexPrice", durable::opt_amt(*index_price)),
                ("futuresPositions", amounts(futures_positions)),
                ("positions", amounts(positions)),
                (
                    "surveillanceCases",
                    durable::list(surveillance_cases, |c| {
                        let SurveillanceCase {
                            account_id,
                            market_id,
                            reason,
                        } = c;
                        Json::obj([
                            ("accountId", durable::text(account_id)),
                            ("marketId", durable::text(market_id)),
                            ("reason", durable::text(reason)),
                        ])
                    }),
                ),
                ("option", option.to_durable()),
                ("combo", combo.to_durable()),
                ("spreadMark", durable::opt_text(spread_mark.as_ref())),
                ("triggers", triggers.to_durable()),
            ]
            .into_iter()
            .map(|(k, v)| (k.to_owned(), v))
            .collect(),
        )
    }

    /// The book [`to_durable`](Self::to_durable) wrote.
    pub fn from_durable(state: &Json) -> Result<OrderBook, StateError> {
        let d = D(state);
        let last_move = match d.at("lastMove")?.0 {
            Json::Null => None,
            _ => {
                let m = d.at("lastMove")?;
                Some(LastMove {
                    previous: m.at("previous")?.opt_amt()?,
                    next: m.at("next")?.amt()?,
                    id: m.at("id")?.num()?,
                })
            }
        };
        Ok(OrderBook {
            market_id: d.at("marketId")?.text()?,
            sequence: d.at("sequence")?.num()?,
            bids: levels_of(d.at("bids")?)?,
            asks: levels_of(d.at("asks")?)?,
            stops: d
                .at("stops")?
                .items()?
                .into_iter()
                .map(stop_of)
                .collect::<Result<_, StateError>>()?,
            index: d
                .at("index")?
                .items()?
                .into_iter()
                .map(|row| {
                    let (id, slot) = row.pair()?;
                    Ok((
                        id.text()?,
                        Slot {
                            side: side_of(slot.at("side")?)?,
                            price: slot.at("price")?.amt()?,
                            put: slot.at("put")?.num()?,
                        },
                    ))
                })
                .collect::<Result<_, StateError>>()?,
            puts: d.at("puts")?.num()?,
            accepted_ids: ids_of(d.at("acceptedIds")?)?,
            oco_members: ids_of(d.at("ocoMembers")?)?,
            last_trade_price: d.at("lastTradePrice")?.opt_amt()?,
            previous_trade_price: d.at("previousTradePrice")?.opt_amt()?,
            last_move,
            moves: d.at("moves")?.num()?,
            mark_price: d.at("markPrice")?.opt_amt()?,
            index_price: d.at("indexPrice")?.opt_amt()?,
            futures_positions: amounts_of(d.at("futuresPositions")?)?,
            positions: amounts_of(d.at("positions")?)?,
            surveillance_cases: d
                .at("surveillanceCases")?
                .items()?
                .into_iter()
                .map(|c| {
                    Ok(SurveillanceCase {
                        account_id: c.at("accountId")?.text()?,
                        market_id: c.at("marketId")?.text()?,
                        reason: c.at("reason")?.text()?,
                    })
                })
                .collect::<Result<_, StateError>>()?,
            option: option::OptionState::from_durable(d.at("option")?)?,
            combo: combo::ComboState::from_durable(d.at("combo")?)?,
            spread_mark: d.at("spreadMark")?.opt_text()?,
            triggers: TriggerState::from_durable(d.at("triggers")?)?,
        })
    }
}
