use postgres::GenericClient;
use service_kit::json::Json;
use service_kit::money::{format_amount, parse_amount};
use service_kit::time::Instant;
use service_kit::trpc::TrpcError;

use super::Deps;
use crate::door::Ctx;
use crate::errors::{Refusal, to_trpc};
use crate::spaces::space::{pg, with};

const MAX_ITEMS: usize = 100;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MarginRow {
    pub loan_id: String,
    pub status: String,
    pub collateral_asset_id: String,
    pub ltv_bps: i64,
    pub cure_collateral_amount: String,
    pub grace_expires_at: Instant,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FrozenCardRow {
    pub id: String,
    pub frozen_by: Option<String>,
}

pub fn bps_ratio(bps: i64) -> Result<String, Refusal> {
    if bps < 0 {
        return Err(Refusal::Other(format!("Not a basis-point value: {bps}")));
    }
    let whole = bps / 10_000;
    let part = format!("{:04}", bps % 10_000);
    let part = part.trim_end_matches('0');
    Ok(if part.is_empty() {
        whole.to_string()
    } else {
        format!("{whole}.{part}")
    })
}

pub fn margin_item(row: &MarginRow) -> Result<Json, Refusal> {
    let calling = row.status != "liquidating";
    let cure = parse_amount(&row.cure_collateral_amount).map_err(Refusal::Other)?;
    Ok(Json::obj([
        ("id", Json::str(format!("margin_health:{}", row.loan_id))),
        ("kind", Json::str("margin_health")),
        ("source", Json::str("bank")),
        (
            "severity",
            Json::str(if calling { "action" } else { "warning" }),
        ),
        (
            "titleKey",
            Json::str(if calling {
                "bank.margin.call_open"
            } else {
                "bank.margin.liquidating"
            }),
        ),
        ("link", Json::str("/bank/loans")),
        ("dueAt", Json::str(row.grace_expires_at.iso())),
        (
            "amount",
            Json::obj([
                ("value", Json::str(format_amount(cure))),
                ("asset", Json::str(row.collateral_asset_id.clone())),
            ]),
        ),
        ("ratio", Json::str(bps_ratio(row.ltv_bps)?)),
    ]))
}

/// A loan whose server loan-to-value is over the owner's margin warning level and has no open call yet (J-home-ia-01 #7).
pub fn margin_warning_item(loan_id: &str, ltv_bps: i64) -> Result<Json, Refusal> {
    Ok(Json::obj([
        ("id", Json::str(format!("margin_health:{loan_id}"))),
        ("kind", Json::str("margin_health")),
        ("source", Json::str("bank")),
        ("severity", Json::str("warning")),
        ("titleKey", Json::str("bank.margin.warning")),
        ("link", Json::str("/bank/loans")),
        ("ratio", Json::str(bps_ratio(ltv_bps)?)),
    ]))
}

/// The person's loans over the margin warning level, each with its server loan-to-value: none while the owner's level
/// is blank (it can be set only with the custodial layer on, env.rs); a mark that cannot be read refuses, never "none".
pub fn over_warning(d: &Deps<'_>, user_id: &str) -> Result<Vec<(String, i64)>, Refusal> {
    d.door.loans_deps(d.now, |l| {
        let Some(level) = l.settings.margin_warning_ltv_bps else {
            return Ok(Vec::new());
        };
        Ok(crate::loans::sweep::mark_user(l, user_id)?
            .loans
            .into_iter()
            .filter(|m| m.ltv_bps > level)
            .map(|m| (m.loan_id, m.ltv_bps))
            .collect())
    })
}

pub fn frozen_card_item(row: &FrozenCardRow) -> Json {
    let by = row.frozen_by.as_deref();
    let by_bank = by == Some("operator");
    let mut fields = vec![
        (
            "id".to_owned(),
            Json::str(format!("card_frozen:{}", row.id)),
        ),
        ("kind".to_owned(), Json::str("card_frozen")),
        ("source".to_owned(), Json::str("bank")),
        (
            "severity".to_owned(),
            Json::str(if by_bank { "info" } else { "action" }),
        ),
        (
            "titleKey".to_owned(),
            Json::str(match by {
                Some("operator") => "bank.card.frozen_by_bank",
                Some("owner") => "bank.card.frozen_by_you",
                _ => "bank.card.frozen",
            }),
        ),
        ("link".to_owned(), Json::str("/bank/cards")),
    ];
    if let Some(who @ ("owner" | "operator")) = by {
        fields.push((
            "reasonCode".to_owned(),
            Json::str(format!("bank.card_frozen_by_{who}")),
        ));
    }
    Json::Object(fields)
}

pub fn list(
    c: &mut impl GenericClient,
    user_id: &str,
    warnings: &[(String, i64)],
) -> Result<Json, Refusal> {
    let margins = c
        .query(
            "SELECT DISTINCT ON (l.id) \
                    l.id::text AS loan_id, l.status::text, l.collateral_asset_id, COALESCE(c.ltv_bps, 0), \
                    COALESCE(c.cure_collateral_amount::text, '0'), \
                    floor(extract(epoch from COALESCE(c.grace_expires_at, now())) * 1000)::int8 \
               FROM bank.loans l \
               LEFT JOIN bank.loan_margin_calls c ON c.loan_id = l.id AND c.cleared_at IS NULL \
              WHERE l.user_id = $1 AND l.status IN ('active', 'margin_call', 'liquidating') \
              ORDER BY l.id, c.sequence DESC NULLS LAST",
            &[&user_id],
        )
        .map_err(|e| pg(&e))?
        .iter()
        .map(|r| {
            Ok(MarginRow {
                loan_id: r.try_get(0).map_err(|e| pg(&e))?,
                status: r.try_get(1).map_err(|e| pg(&e))?,
                collateral_asset_id: r.try_get(2).map_err(|e| pg(&e))?,
                ltv_bps: i64::from(r.try_get::<_, i32>(3).map_err(|e| pg(&e))?),
                cure_collateral_amount: r.try_get(4).map_err(|e| pg(&e))?,
                grace_expires_at: Instant(r.try_get(5).map_err(|e| pg(&e))?),
            })
        })
        .collect::<Result<Vec<MarginRow>, Refusal>>()?;
    let cards = c
        .query(
            "SELECT id::text, frozen_by FROM bank.cards WHERE user_id = $1 AND status = 'frozen' ORDER BY created_at, id",
            &[&user_id],
        )
        .map_err(|e| pg(&e))?
        .iter()
        .map(|r| {
            Ok(FrozenCardRow {
                id: r.try_get(0).map_err(|e| pg(&e))?,
                frozen_by: r.try_get(1).map_err(|e| pg(&e))?,
            })
        })
        .collect::<Result<Vec<FrozenCardRow>, Refusal>>()?;
    items(margins, warnings, &cards)
}

pub fn items(
    mut margins: Vec<MarginRow>,
    warnings: &[(String, i64)],
    cards: &[FrozenCardRow],
) -> Result<Json, Refusal> {
    margins.sort_by_key(|m| m.grace_expires_at.0);
    let mut out = margins
        .iter()
        .map(margin_item)
        .collect::<Result<Vec<Json>, Refusal>>()?;
    for (loan_id, ltv_bps) in warnings {
        if !margins.iter().any(|m| &m.loan_id == loan_id) {
            out.push(margin_warning_item(loan_id, *ltv_bps)?);
        }
    }
    out.extend(cards.iter().map(frozen_card_item));
    out.truncate(MAX_ITEMS);
    Ok(Json::obj([("items", Json::Array(out))]))
}

pub fn answer(d: &Deps<'_>, ctx: &Ctx<'_>) -> Option<Result<Json, TrpcError>> {
    if ctx.call.path != "workItems.list" {
        return None;
    }
    let p = ctx.principal?;
    let set = |v: &Option<String>| v.as_deref().is_some_and(|s| !s.is_empty());
    if set(&p.kid) || set(&p.sub_account) {
        return Some(Err(TrpcError::plain(
            "FORBIDDEN",
            "Sign in on this device to see what needs you [bank.work_items_delegated]",
        )));
    }
    let listed = over_warning(d, &p.user_id)
        .and_then(|warnings| with(d.store(), |c| list(c, &p.user_id, &warnings)));
    Some(listed.map_err(|r| {
        to_trpc(r, || {
            service_kit::approvals::random_uuid().unwrap_or_default()
        })
    }))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]

    use super::*;

    #[test]
    fn basis_points_read_as_the_contracts_ratio() {
        assert_eq!(
            [0, 1, 7500, 7812, 10_000, 12_345]
                .map(|b| bps_ratio(b).unwrap())
                .to_vec(),
            ["0", "0.0001", "0.75", "0.7812", "1", "1.2345"]
        );
        assert!(bps_ratio(-1).is_err());
    }

    // Catches: a loan already in a margin call listed twice (its call and a warning), or a warning that drops its server
    // loan-to-value; both are plain Json items, so types miss it, and the db test never sets a warning level.
    #[test]
    fn a_loan_over_the_warning_level_is_a_warning_with_its_ratio_unless_its_call_is_already_listed()
    {
        let call = MarginRow {
            loan_id: "in-call".to_owned(),
            status: "margin_call".to_owned(),
            collateral_asset_id: "BTC".to_owned(),
            ltv_bps: 8100,
            cure_collateral_amount: "0.01".to_owned(),
            grace_expires_at: Instant(0),
        };
        let warnings = [("in-call".to_owned(), 8100), ("near".to_owned(), 7812)];
        let listed = items(vec![call], &warnings, &[]).unwrap();
        let Some(Json::Array(list)) = listed.get("items") else {
            panic!("{}", listed.compact())
        };
        let titles: Vec<String> = list
            .iter()
            .map(|i| i.get("titleKey").unwrap().compact())
            .collect();
        assert_eq!(
            titles,
            ["\"bank.margin.call_open\"", "\"bank.margin.warning\""]
        );
        let near = &list[1];
        assert_eq!(near.get("severity").unwrap().compact(), "\"warning\"");
        assert_eq!(
            near.get("titleKey").unwrap().compact(),
            "\"bank.margin.warning\""
        );
        assert_eq!(near.get("ratio").unwrap().compact(), "\"0.7812\"");
    }
}
