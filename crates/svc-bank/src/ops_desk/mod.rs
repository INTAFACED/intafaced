pub mod balances;
pub mod partner_recon;
pub mod pauses;
pub mod shops;
pub mod stops;
pub mod transfer_reads;

use service_kit::json::Json;
use service_kit::money::{Amount, parse_amount};
use service_kit::schema::Value;
use service_kit::time::js_date;
use service_kit::trpc::TrpcError;

use crate::db::Store;
use crate::door::Ctx;
use crate::errors::{Refusal, to_trpc};
use crate::ops_approval;
use crate::partner::refuse;
use crate::partner::router::Wiring as PartnerWiring;
use crate::spaces::{ports::Directory, space::with};
use crate::transfers::terms::{self, TermsRow};
use crate::transfers::{Deps, Wiring, personal};

fn text<'v>(v: &'v Value, key: &str) -> &'v str {
    v.get(key).as_str().unwrap_or_default()
}

fn opt_text<'v>(v: &'v Value, key: &str) -> Option<&'v str> {
    v.get(key).as_str()
}

fn bool_of(v: &Value, key: &str) -> bool {
    matches!(v.get(key), Value::Bool(true))
}

fn int_of(v: &Value, key: &str) -> Option<i64> {
    v.get(key).as_whole()
}

fn amount(s: &str) -> Result<Amount, Refusal> {
    parse_amount(s).map_err(Refusal::Other)
}

fn f(k: &str, v: impl Into<String>) -> (String, String) {
    (k.to_owned(), v.into())
}

fn history_limit(input: &Value) -> Result<Option<(&str, i64)>, Refusal> {
    match (opt_text(input, "historyFor"), int_of(input, "historyLimit")) {
        (None, _) => Ok(None),
        (Some(_), None) => Err(refuse(
            "bank.validation_failed",
            "historyLimit is required with historyFor; blank is not 50",
        )),
        (Some(id), Some(limit)) => Ok(Some((id, limit))),
    }
}

fn held_sends(d: &Deps<'_>, input: &Value) -> Result<Json, Refusal> {
    let limit = int_of(input, "limit").unwrap_or(50);
    let rows = personal::held_for_review(d, limit)?;
    Ok(Json::Array(
        rows.into_iter()
            .map(|(view, from, to)| {
                let mut fields = view.fields();
                fields.push(("fromUserId".to_owned(), Json::str(from)));
                fields.push(("toUserId".to_owned(), Json::str(to)));
                Json::Object(fields)
            })
            .collect(),
    ))
}

fn publish_transfer_terms(d: &Deps<'_>, input: &Value) -> Result<Json, Refusal> {
    let per = amount(text(input, "perTransferLimit"))?;
    let daily = amount(text(input, "dailyLimit"))?;
    let fee = amount(text(input, "fee"))?;
    terms::assert_transfer_terms(per, daily)?;
    let asset = text(input, "assetId");
    let approved = ops_approval::consume(
        d.w.approvals.as_ref(),
        input,
        "bank.ops.publishTransferTerms",
        &terms::publish_fields(asset, per, daily, fee),
    )?;
    let published = with(d.store, |c| {
        terms::publish(
            c,
            service_kit::money::js_trim(asset),
            TermsRow {
                per_transfer_limit: per,
                daily_limit: daily,
                fee,
            },
        )
    })?;
    let mut out = published.fields();
    out.push(("approvedBy".to_owned(), Json::str(approved.approver_id)));
    Ok(Json::Object(out))
}

fn asset_pauses(d: &Deps<'_>, input: &Value) -> Result<Json, Refusal> {
    let history = history_limit(input)?;
    let assets = with(d.store, pauses::list)?;
    let history = match history {
        Some((asset, limit)) => with(d.store, |c| pauses::history_of(c, asset, limit))?,
        None => Vec::new(),
    };
    let k = |k: &str, v: Json| (k.to_owned(), v);
    Ok(Json::Object(vec![
        k(
            "owners",
            Json::Object(vec![
                k("assetPause", Json::str("svc-bank")),
                k("postingFreeze", Json::str("svc-ledger")),
                k("accountFreeze", Json::str("svc-identity")),
            ]),
        ),
        k(
            "assets",
            Json::Array(assets.iter().map(pauses::PauseState::json).collect()),
        ),
        k(
            "history",
            Json::Array(history.iter().map(pauses::HistoryRow::json).collect()),
        ),
    ]))
}

fn set_asset_pause(d: &Deps<'_>, input: &Value) -> Result<Json, Refusal> {
    let change = pauses::Change {
        asset_id: text(input, "assetId"),
        borrow_paused: bool_of(input, "borrowPaused"),
        supply_paused: bool_of(input, "supplyPaused"),
        expected_revision: int_of(input, "expectedRevision").unwrap_or(-1),
        reason: text(input, "reason"),
    };
    let fields = [
        f("assetId", change.asset_id),
        f("borrowPaused", change.borrow_paused.to_string()),
        f("supplyPaused", change.supply_paused.to_string()),
        f("revision", (change.expected_revision + 1).to_string()),
    ];
    let (state, replayed) = pauses::set(d.store, &change, || {
        ops_approval::consume(
            d.w.approvals.as_ref(),
            input,
            "bank.ops.setAssetPause",
            &fields,
        )
        .map(|a| a.approver_id)
    })?;
    Ok(state.json_replayed(replayed))
}

fn partner_stops(d: &Deps<'_>, input: &Value) -> Result<Json, Refusal> {
    let history = history_limit(input)?;
    let partners = with(d.store, stops::list)?;
    let history = match history {
        Some((partner, limit)) => with(d.store, |c| stops::history_of(c, partner, limit))?,
        None => Vec::new(),
    };
    Ok(Json::Object(vec![
        (
            "kinds".to_owned(),
            Json::Array(stops::KINDS.iter().map(|k| Json::str(*k)).collect()),
        ),
        (
            "partners".to_owned(),
            Json::Array(partners.iter().map(stops::StopState::json).collect()),
        ),
        (
            "history".to_owned(),
            Json::Array(history.iter().map(stops::HistoryRow::json).collect()),
        ),
    ]))
}

fn set_partner_stop(d: &Deps<'_>, input: &Value) -> Result<Json, Refusal> {
    let kinds: Vec<String> = input
        .get("stoppedKinds")
        .as_array()
        .unwrap_or_default()
        .iter()
        .filter_map(|k| k.as_str().map(str::to_owned))
        .collect();
    let change = stops::Change {
        partner_id: text(input, "partnerId"),
        stopped_kinds: &kinds,
        expected_revision: int_of(input, "expectedRevision").unwrap_or(-1),
        reason: text(input, "reason"),
    };
    let fields = [
        f("partnerId", change.partner_id),
        f("stoppedKinds", stops::normal_kinds(&kinds).join(",")),
        f("revision", (change.expected_revision + 1).to_string()),
    ];
    let (state, replayed) = stops::set(d.store, &change, || {
        ops_approval::consume(
            d.w.approvals.as_ref(),
            input,
            "bank.ops.setPartnerStop",
            &fields,
        )
        .map(|a| a.approver_id)
    })?;
    Ok(state.json_replayed(replayed))
}

fn call(d: &Deps<'_>, people: &dyn Directory, ctx: &Ctx<'_>) -> Option<Result<Json, Refusal>> {
    let user = ctx
        .principal
        .map(|p| p.user_id.as_str())
        .unwrap_or_default();
    let input = &ctx.input;
    Some(match ctx.call.path {
        "ops.heldSends" => held_sends(d, input),
        "ops.releaseHeldSend" => (|| {
            let transfer_id = text(input, "transferId");
            ops_approval::consume(
                d.w.approvals.as_ref(),
                input,
                "bank.release_held_send",
                &[f("transferId", transfer_id)],
            )?;
            personal::release_held(d, transfer_id).map(|v| v.json())
        })(),
        "ops.rejectHeldSend" => {
            personal::reject_held(d, text(input, "transferId"), user).map(|v| v.json())
        }
        "ops.publishTransferTerms" => publish_transfer_terms(d, input),
        "ops.transferDetail" => {
            let id = text(input, "id");
            transfer_reads::detail_audit(user, id)
                .and_then(|()| with(d.store, |c| transfer_reads::detail(c, id)))
        }
        "ops.customerBalances" => {
            let owner = text(input, "userId");
            balances::audit(user, owner, "breakdown")
                .and_then(|()| balances::breakdown(d.store, d.ledger, &d.money(), owner))
        }
        "ops.customerPartnerBalances" => {
            let owner = text(input, "userId");
            balances::partner_audit(user, owner)
                .and_then(|()| balances::partner_held(d.store, &d.money(), owner))
        }
        "ops.customerTransfers" => {
            let owner = text(input, "userId");
            let limit = int_of(input, "limit").unwrap_or_default();
            transfer_reads::customer_transfers_audit(user, owner).and_then(|()| {
                with(d.store, |c| {
                    transfer_reads::customer_transfers(c, owner, limit)
                })
            })
        }
        "ops.customerBalanceEntries" => {
            let owner = text(input, "userId");
            balances::audit(user, owner, "entries").and_then(|()| {
                balances::entries(
                    d.store,
                    d.ledger,
                    &d.money(),
                    owner,
                    text(input, "assetId"),
                    opt_text(input, "cursor"),
                    int_of(input, "limit"),
                )
            })
        }
        "ops.assetPauses" => asset_pauses(d, input),
        "ops.setAssetPause" => set_asset_pause(d, input),
        "ops.partnerPayInRecon" => (|| {
            let from = js_date(text(input, "from")).ok_or_else(|| {
                refuse(
                    "bank.validation_failed",
                    "from is not a valid ISO timestamp",
                )
            })?;
            let to = js_date(text(input, "to")).ok_or_else(|| {
                refuse("bank.validation_failed", "to is not a valid ISO timestamp")
            })?;
            partner_recon::recon(
                d.partner.partner.as_ref(),
                d.partner.pay_in.as_ref(),
                from,
                to,
                d.now,
            )
        })(),
        "ops.shopRail" => with(d.store, shops::rail),
        "ops.shopDays" => with(d.store, shops::days),
        "ops.shopMoney" => with(d.store, shops::money),
        "ops.shopAlarms" => {
            with(d.store, shops::alarms).map(|rows| Json::Array(shops::shown(&rows, people)))
        }
        "ops.settleShopAlarm" => {
            let said = shops::Said {
                who: user,
                why: text(input, "reason"),
                settled: bool_of(input, "settled"),
                gave: input.has("gave").then(|| bool_of(input, "gave")),
                now: d.now.0,
            };
            with(d.store, |c| shops::settle(c, text(input, "id"), &said))
                .map(|row| shops::shown(&[row], people).pop().unwrap_or(Json::Null))
        }
        "ops.partnerStops" => partner_stops(d, input),
        "ops.setPartnerStop" => set_partner_stop(d, input),
        _ => return None,
    })
}

pub fn answer(
    w: &Wiring,
    spaces: &crate::spaces::Wiring,
    partner: &PartnerWiring,
    store: &Store,
    ctx: &Ctx<'_>,
) -> Option<Result<Option<Json>, TrpcError>> {
    let custody = partner.custody(store, w.lock.as_ref());
    let d = Deps {
        store,
        ledger: spaces.ledger.as_ref(),
        custody: &custody,
        partner,
        w,
        now: ctx.now,
    };
    let out = call(&d, spaces.directory.as_ref(), ctx)?;
    Some(out.map(Some).map_err(|r| {
        to_trpc(r, || {
            service_kit::approvals::random_uuid().unwrap_or_default()
        })
    }))
}
