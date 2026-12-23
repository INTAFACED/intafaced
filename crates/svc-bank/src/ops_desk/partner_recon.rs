use std::collections::BTreeMap;

use service_kit::json::Json;
use service_kit::money::{Amount, format_amount};
use service_kit::time::Instant;

use crate::errors::Refusal;
use crate::partner::pay_in::{self, Kept, PayInRail};
use crate::partner::record::RECORD_ID;
use crate::partner::{Move, TestPartner, label, refuse};

pub const PAY_IN_KEY_PREFIX: &str = "bank.pay-in:";
const MAX_WINDOW_MS: i64 = 93 * 86_400_000;

fn signed(a: Amount) -> String {
    if a < Amount::ZERO {
        format!("-{}", format_amount(-a))
    } else {
        format_amount(a)
    }
}

fn unknown_side(
    partner_id: Option<&str>,
    display_name: Option<&str>,
    test: Option<bool>,
    code: &str,
    message: &str,
) -> Json {
    Json::obj([
        ("state", Json::str("unknown")),
        ("partnerId", partner_id.map_or(Json::Null, Json::str)),
        ("displayName", display_name.map_or(Json::Null, Json::str)),
        ("test", test.map_or(Json::Null, Json::Bool)),
        ("code", Json::str(code)),
        ("message", Json::str(message)),
    ])
}

#[derive(Default)]
struct AssetTotals {
    app: Amount,
    partner: Amount,
    all_matched: bool,
}

struct Line {
    key: String,
    user_id: String,
    asset_id: String,
    at: Instant,
    app_amount: Option<Amount>,
    partner_amount: Option<Amount>,
    partner_asset_id: Option<String>,
    status: &'static str,
}

pub fn recon(
    partner: Option<&TestPartner>,
    rail: Option<&PayInRail>,
    from: Instant,
    to: Instant,
    now: Instant,
) -> Result<Json, Refusal> {
    if from >= to {
        return Err(refuse(
            "bank.validation_failed",
            "The period must start before it ends",
        ));
    }
    if to.0.saturating_sub(from.0) > MAX_WINDOW_MS {
        return Err(refuse(
            "bank.validation_failed",
            "The reconciliation period may cover at most 93 days",
        ));
    }
    let period_open = to > now;
    let envelope = |side: Json| {
        Json::obj([
            ("from", Json::str(from.iso())),
            ("to", Json::str(to.iso())),
            ("periodOpen", Json::Bool(period_open)),
            ("partner", side),
        ])
    };
    let (Some(partner), Some(rail)) = (partner, rail) else {
        return Ok(envelope(unknown_side(
            None,
            None,
            None,
            "bank.no_partner_bank",
            "No partner pay-in rail is wired, so partner pay-ins are not known.",
        )));
    };

    let snap = rail.recon_snapshot(partner, PAY_IN_KEY_PREFIX, from, to);

    if snap.partner_down {
        return Ok(envelope(unknown_side(
            Some(RECORD_ID),
            Some(label()),
            Some(true),
            "bank.partner_unavailable",
            "The partner could not be read, so its pay-ins are not known.",
        )));
    }

    let Some(polled_at) = snap.last_poll_ok_at else {
        return Ok(envelope(unknown_side(
            Some(RECORD_ID),
            Some(label()),
            Some(true),
            "bank.chain_unavailable",
            "The chain has not completed a pay-in scan yet, so our pay-in record is not known.",
        )));
    };
    if snap.last_poll_error.is_some() {
        return Ok(envelope(unknown_side(
            Some(RECORD_ID),
            Some(label()),
            Some(true),
            "bank.chain_unavailable",
            "The last chain pay-in scan failed, so our pay-in record is not known.",
        )));
    }
    if polled_at < from || (to <= now && polled_at < to) {
        return Ok(envelope(unknown_side(
            Some(RECORD_ID),
            Some(label()),
            Some(true),
            "bank.chain_unavailable",
            "Our pay-in chain scan has not yet covered the requested period.",
        )));
    }
    let read_through = if polled_at < to { polled_at } else { to };

    let mut merged: BTreeMap<String, (Option<Kept>, Option<Move>)> = BTreeMap::new();
    for k in snap.app_confirmed_in_period {
        let p = snap.partner_by_key.get(&k.key).cloned();
        merged.insert(k.key.clone(), (Some(k), p));
    }
    for m in snap.partner_in_period {
        if merged.contains_key(&m.key) {
            continue;
        }
        let a = snap.app_by_key.get(&m.key).cloned();
        merged.insert(m.key.clone(), (a, Some(m)));
    }

    let mut lines: Vec<Line> = Vec::with_capacity(merged.len());
    let mut totals: BTreeMap<String, AssetTotals> = BTreeMap::new();
    let add_amount = |slot: &mut Amount, delta: Amount| -> Result<(), Refusal> {
        *slot = slot
            .checked_add(delta)
            .ok_or_else(|| Refusal::Other("partner pay-in recon total overflowed".to_owned()))?;
        Ok(())
    };

    for (key, (app, partner_move)) in merged {
        let status = match (&app, &partner_move) {
            (Some(_), None) => "not_reported_by_partner",
            (None, Some(_)) => "not_in_app",
            (Some(a), Some(p)) => {
                if a.amount == p.amount
                    && p.to.asset_id == pay_in::ASSET
                    && p.to.user_id == a.user_id
                {
                    "matched"
                } else {
                    "amounts_differ"
                }
            }
            (None, None) => continue,
        };
        let asset_id = app
            .as_ref()
            .map(|_| pay_in::ASSET.to_owned())
            .or_else(|| partner_move.as_ref().map(|p| p.to.asset_id.clone()))
            .unwrap_or_else(|| pay_in::ASSET.to_owned());
        let user_id = app
            .as_ref()
            .map(|a| a.user_id.clone())
            .or_else(|| partner_move.as_ref().map(|p| p.to.user_id.clone()))
            .unwrap_or_default();
        let at = app
            .as_ref()
            .map(|a| a.seen_at)
            .or_else(|| partner_move.as_ref().map(|p| p.moved_at))
            .unwrap_or(now);

        if let Some(a) = &app {
            let entry = totals
                .entry(pay_in::ASSET.to_owned())
                .or_insert(AssetTotals {
                    app: Amount::ZERO,
                    partner: Amount::ZERO,
                    all_matched: true,
                });
            add_amount(&mut entry.app, a.amount)?;
            if status != "matched" {
                entry.all_matched = false;
            }
        }
        if let Some(p) = &partner_move {
            let entry = totals.entry(p.to.asset_id.clone()).or_insert(AssetTotals {
                app: Amount::ZERO,
                partner: Amount::ZERO,
                all_matched: true,
            });
            add_amount(&mut entry.partner, p.amount)?;
            if status != "matched" {
                entry.all_matched = false;
            }
        }

        lines.push(Line {
            key,
            user_id,
            asset_id,
            at,
            app_amount: app.as_ref().map(|a| a.amount),
            partner_amount: partner_move.as_ref().map(|p| p.amount),
            partner_asset_id: partner_move.as_ref().map(|p| p.to.asset_id.clone()),
            status,
        });
    }

    lines.sort_by(|a, b| a.at.cmp(&b.at).then_with(|| a.key.cmp(&b.key)));

    let mut total_rows: Vec<(bool, Json)> = Vec::with_capacity(totals.len());
    for (asset_id, t) in totals {
        let diff = t
            .partner
            .checked_sub(t.app)
            .ok_or_else(|| Refusal::Other("partner pay-in recon diff overflowed".to_owned()))?;
        let matched = t.all_matched && diff == Amount::ZERO;
        total_rows.push((
            matched,
            Json::obj([
                ("assetId", Json::str(asset_id)),
                ("appTotal", Json::str(format_amount(t.app))),
                ("partnerTotal", Json::str(format_amount(t.partner))),
                ("difference", Json::str(signed(diff))),
                ("matched", Json::Bool(matched)),
            ]),
        ));
    }

    let compared = lines.len();
    let verdict = if lines.is_empty() {
        "nothing_to_compare"
    } else if lines.iter().all(|l| l.status == "matched") && total_rows.iter().all(|(m, _)| *m) {
        "matched"
    } else {
        "break"
    };
    let matched = verdict == "matched";

    let line_json: Vec<Json> = lines
        .into_iter()
        .map(|l| {
            Json::obj([
                ("key", Json::str(l.key)),
                ("userId", Json::str(l.user_id)),
                ("assetId", Json::str(l.asset_id)),
                ("at", Json::str(l.at.iso())),
                (
                    "appAmount",
                    l.app_amount
                        .map_or(Json::Null, |a| Json::str(format_amount(a))),
                ),
                (
                    "partnerAmount",
                    l.partner_amount
                        .map_or(Json::Null, |a| Json::str(format_amount(a))),
                ),
                (
                    "partnerAssetId",
                    l.partner_asset_id.map_or(Json::Null, Json::str),
                ),
                ("status", Json::str(l.status)),
            ])
        })
        .collect();

    Ok(envelope(Json::obj([
        ("state", Json::str("read")),
        ("partnerId", Json::str(RECORD_ID)),
        ("displayName", Json::str(label())),
        ("test", Json::Bool(true)),
        ("asOf", Json::str(read_through.iso())),
        ("verdict", Json::str(verdict)),
        ("matched", Json::Bool(matched)),
        (
            "compared",
            Json::int(i64::try_from(compared).unwrap_or(i64::MAX)),
        ),
        (
            "totals",
            Json::Array(total_rows.into_iter().map(|(_, j)| j).collect()),
        ),
        ("lines", Json::Array(line_json)),
    ])))
}
