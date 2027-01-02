use std::collections::BTreeMap;

use service_kit::json::Json;
use service_kit::money::{Amount, format_amount};
use service_kit::schema::Value;
use service_kit::server::Response;

use super::Deps;
use super::ledger::Ledger;
use crate::db::{StoreError, with_client};
use crate::partner::TestPartner;

pub struct Wiring {
    pub ledger: Box<dyn Ledger>,
}

impl Wiring {
    pub fn from_env(env: &BTreeMap<String, String>) -> Result<Wiring, String> {
        Ok(Wiring {
            ledger: super::wire::ledger_from_env(env)?,
        })
    }
}

struct Check {
    user_id: String,
    sub_account_ids: Vec<String>,
    sub_accounts_only: bool,
}

fn parse(body: &Value) -> Check {
    let mut sub_account_ids: Vec<String> = Vec::new();
    for id in body.get("subAccountIds").as_array().unwrap_or_default() {
        let lower = id.as_str().unwrap_or_default().to_lowercase();
        if !sub_account_ids.contains(&lower) {
            sub_account_ids.push(lower);
        }
    }
    Check {
        user_id: body
            .get("userId")
            .as_str()
            .unwrap_or_default()
            .to_lowercase(),
        sub_account_ids,
        sub_accounts_only: body.get("scope").as_str() == Some("sub_accounts"),
    }
}

/// What still pays later for them, and what is on its way to them or to whom they pay: of their own orders, and of refunds to them or from their shop.
const PLANNED: &str = "SELECT (SELECT count(*) FROM bank.dated_bills WHERE user_id=ANY($1::text[]) AND stage IN ('waiting','reserved','cancelling'))
  + (SELECT count(*) FROM bank.bank_plans WHERE user_id=ANY($1::text[]) AND monthly_zone IS NOT NULL AND NOT monthly_stopped)";
const ON_THE_WAY: &str = "SELECT (SELECT count(*) FROM bank.bank_orders o JOIN bank.bank_plans p ON p.id=o.plan
    WHERE p.user_id=ANY($1::text[]) AND o.stage IN ('submitting','accepted','on_way','review','returning','kept'))
  + (SELECT count(*) FROM bank.shop_refunds r JOIN bank.bank_orders o ON o.id=r.paid JOIN bank.bank_plans p ON p.id=o.plan
    WHERE r.refused_ms IS NULL AND r.back_ms IS NULL AND (r.user_id=ANY($1::text[]) OR p.user_id=ANY($1::text[])))";

/// What the bank holds for them in its own book. Err: it can't say now, and then nobody may take it for nothing.
fn at_the_bank(partner: &TestPartner, ids: &[String]) -> Result<Vec<(String, Amount)>, String> {
    let state = partner.lock();
    if ids.iter().any(|id| state.down(id)) {
        return Err("the bank does not say what it holds".to_owned());
    }
    let theirs = state.book.accounts().iter();
    Ok(theirs
        .filter(|(account, held)| ids.contains(&account.user_id) && !held.is_zero())
        .map(|(account, held)| (account.asset_id.clone(), *held))
        .collect())
}

/// Money they are paying in now. One that was opened and never paid stops counting when its quote has run out.
const PAYING_IN: &str = "SELECT count(*) FROM bank.add_money_requests a JOIN bank.ramp_onramp_quotes q ON q.id=a.quote_id
  WHERE a.user_id=ANY($1::text[]) AND (a.status='pending' OR (a.status IN ('opening','opened') AND q.expires_at>now()))";
/// What a shop still holds on a card of theirs, also on one they have closed: it lies apart from their balance.
const HELD_BY_SHOPS: &str =
    "SELECT count(*) FROM bank.purchase_status s JOIN bank.cards c ON c.id=s.card_id
  WHERE c.user_id=ANY($1::text[]) AND s.held>0";

const COUNTS: [(&str, &[&str]); 6] = [
    (
        "loans",
        &["pending", "active", "margin_call", "liquidating"],
    ),
    ("cards", &["active", "frozen"]),
    ("scheduled_transfers", &["active", "paused"]),
    ("ramp_onramps", &["pending"]),
    ("ramp_offramps", &["pending"]),
    ("earn_positions", &["pending", "active"]),
];

fn run(d: &Deps<'_>, check: &Check) -> Result<Json, String> {
    let subs: Vec<&String> = check
        .sub_account_ids
        .iter()
        .filter(|id| **id != check.user_id)
        .collect();
    let mut owners: Vec<(&str, &str)> = Vec::new();
    if !check.sub_accounts_only {
        owners.push(("user", &check.user_id));
    }
    owners.extend(subs.iter().map(|id| ("subaccount", id.as_str())));
    let ledger = d.wiring.closure.ledger.as_ref();
    let mut ids: Vec<String> = Vec::new();
    if !check.sub_accounts_only {
        ids.push(check.user_id.clone());
    }
    ids.extend(subs.iter().map(|s| (*s).clone()));
    let mut held: Vec<(String, Amount)> = Vec::new();
    for (owner_type, owner_id) in owners {
        let rows = ledger.balances(owner_type, owner_id)?.into_iter();
        held.extend(rows.map(|row| (row.account.asset_id, row.amount)));
    }
    if let Some(partner) = d.partner {
        held.extend(at_the_bank(partner, &ids)?);
    }
    let mut totals: BTreeMap<String, Amount> = BTreeMap::new();
    for (asset, amount) in held {
        let total = totals.entry(asset).or_insert(Amount::ZERO);
        *total = total
            .checked_add(amount)
            .ok_or_else(|| "a total does not fit".to_owned())?;
    }
    let balances: Vec<Json> = totals
        .iter()
        .filter(|(_, amount)| !amount.is_zero())
        .map(|(asset, amount)| {
            Json::obj([
                ("assetId", Json::str(asset.clone())),
                ("amount", Json::str(format_amount(*amount))),
            ])
        })
        .collect();

    let pool = d.store.pool().map_err(|e| e.message)?;
    let (counts, planned, on_the_way) = with_client(pool, |c| {
        let counts = COUNTS
            .iter()
            .map(|(table, statuses)| {
                let statuses: Vec<String> = statuses.iter().map(|s| format!("'{s}'")).collect();
                let sql = format!(
                    "SELECT count(*)::int AS n FROM \"bank\".\"{table}\" WHERE status IN ({}) AND user_id = ANY($1::text[])",
                    statuses.join(", ")
                );
                let n: i32 = c.query_one(&sql, &[&ids])?.try_get(0)?;
                Ok::<_, StoreError>(i64::from(n))
            })
            .collect::<Result<Vec<i64>, StoreError>>()?;
        let mut of = |sql: &str| -> Result<i64, StoreError> {
            Ok(c.query_one(sql, &[&ids])?.try_get(0)?)
        };
        let mut on_the_way = of(ON_THE_WAY)?;
        for more in [PAYING_IN, HELD_BY_SHOPS] {
            on_the_way = on_the_way.saturating_add(of(more)?);
        }
        Ok((counts, of(PLANNED)?, on_the_way))
    })
    .map_err(|e| e.message)?;
    let n = |i: usize| counts.get(i).copied().unwrap_or(0);
    let mut blockers: Vec<Json> = Vec::new();
    let mut push = |code: &str, count: i64| {
        if count > 0 {
            blockers.push(Json::obj([
                ("code", Json::str(code)),
                ("count", Json::int(count)),
            ]));
        }
    };
    push(
        "balance_remaining",
        i64::try_from(balances.len()).unwrap_or(i64::MAX),
    );
    push("open_loan", n(0));
    push("active_card", n(1));
    push("active_schedule", n(2).saturating_add(planned));
    push(
        "pending_ramp",
        n(3).saturating_add(n(4)).saturating_add(on_the_way),
    );
    push("earn_position", n(5));
    Ok(Json::obj([
        ("asOf", Json::str(d.now.iso())),
        ("blockers", Json::Array(blockers)),
        ("balances", Json::Array(balances)),
    ]))
}

pub fn job(d: &Deps<'_>, path: &str, body: &Value) -> Option<Response> {
    if path != "/internal/closure-check" {
        return None;
    }
    Some(match run(d, &parse(body)) {
        Ok(answer) => Response {
            status: 200,
            body: answer.compact(),
        },
        Err(_) => Response {
            status: 503,
            body: Json::obj([
                ("error", Json::str("closure check unavailable")),
                ("code", Json::str("bank.closure_check_unavailable")),
            ])
            .compact(),
        },
    })
}
