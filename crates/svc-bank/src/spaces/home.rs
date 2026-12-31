use service_kit::json::Json;
use service_kit::money::{Amount, format_amount};
use service_kit::schema::Value;
use service_kit::time::{Instant, zod_datetime};

use super::ports::Ledger;
use super::space::{self, Money, pg, reported, with};
use crate::db::Store;
use crate::errors::Refusal;
use crate::partner::refuse;

pub enum Profile {
    Personal,
    Business,
}

fn not_held() -> Refusal {
    refuse("bank.profile_not_held", "This profile is not one you hold")
}

fn business_id(profile: &str) -> Option<&str> {
    let id = profile.strip_prefix("business:")?;
    let groups: Vec<&str> = id.split('-').collect();
    let ok = groups.len() == 5
        && groups.iter().zip([8, 4, 4, 4, 12]).all(|(g, n)| {
            g.len() == n
                && g.bytes()
                    .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
        });
    ok.then_some(id)
}

pub fn resolve(pool: &Store, user_id: &str, profile: Option<&str>) -> Result<Profile, Refusal> {
    let Some(profile) = profile.filter(|p| *p != "personal") else {
        return Ok(Profile::Personal);
    };
    let Some(account_id) = business_id(profile) else {
        return Err(not_held());
    };
    let row = with(pool, |c| {
        c.query(
            "SELECT 1 FROM bank.business_accounts a \
             JOIN bank.business_members m ON m.account_id = a.id AND m.user_id = $1 \
             WHERE a.id = $2::text::uuid AND a.status = 'active'",
            &[&user_id, &account_id],
        )
        .map_err(|e| pg(&e))
    })?;
    if row.is_empty() {
        return Err(not_held());
    }
    Ok(Profile::Business)
}

pub fn personal_only(pool: &Store, user_id: &str, profile: Option<&str>) -> Result<(), Refusal> {
    match resolve(pool, user_id, profile)? {
        Profile::Personal => Ok(()),
        Profile::Business => Err(refuse(
            "bank.company_account_unwired",
            "A business profile has no company account of its own in this build, so personal money is not shown as company money",
        )),
    }
}

fn is_asset_code(s: &str) -> bool {
    (2..=16).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
}

fn allowed(raw: Option<&str>) -> Result<Vec<String>, Refusal> {
    let t = raw.map(service_kit::money::js_trim).unwrap_or_default();
    let mut ids: Vec<String> = Vec::new();
    if !t.is_empty() {
        for c in t.split(',') {
            let id = service_kit::money::js_trim(c).to_uppercase();
            if !ids.contains(&id) {
                ids.push(id);
            }
        }
    }
    if ids.is_empty() || ids.iter().any(|id| !is_asset_code(id)) {
        return Err(refuse(
            "bank.account_currencies_unset",
            "The owner has not published which currencies an account can hold, so none can be added",
        ));
    }
    Ok(ids)
}

fn currency(asset_id: &str, space_id: &str, balance: Amount) -> Json {
    Json::obj([
        ("assetId", Json::str(asset_id)),
        ("spaceId", Json::str(space_id)),
        ("balance", Json::str(format_amount(balance))),
    ])
}

pub fn currencies_list(
    pool: &Store,
    money: &Money<'_>,
    owner_list: Option<&str>,
    user_id: &str,
) -> Result<Json, Refusal> {
    space::ensure_held_primaries(pool, money, user_id, None);
    let rows = with(pool, |c| {
        c.query(
            "SELECT id::text, asset_id FROM bank.spaces WHERE user_id = $1 AND kind = 'primary' AND archived_at IS NULL \
             AND removed_at IS NULL ORDER BY asset_id ASC",
            &[&user_id],
        )
        .map_err(|e| pg(&e))
    })?;
    let mut main: Vec<(String, Amount)> = Vec::new();
    if let Some(p) = money.held(user_id) {
        for b in p.balances(user_id, money.now) {
            if b.account.space_id.is_none() {
                main.push((b.account.asset_id.clone(), reported(&b)?));
            }
        }
    } else {
        for b in money
            .ledger
            .balances("user", user_id)
            .map_err(Refusal::Other)?
        {
            if b.kind == "available" && b.purpose.is_empty() {
                main.push((b.asset_id, b.amount));
            }
        }
    }
    let figure = |asset: &str| {
        main.iter()
            .rev()
            .find(|(a, _)| a == asset)
            .map_or(Amount::ZERO, |(_, v)| *v)
    };
    let currencies: Vec<(String, String)> = rows.iter().map(|r| (r.get(1), r.get(0))).collect();
    let list = Json::Array(
        currencies
            .iter()
            .map(|(a, s)| currency(a, s, figure(a)))
            .collect(),
    );
    match allowed(owner_list) {
        Ok(ids) => Ok(Json::obj([
            ("currencies", list),
            (
                "addable",
                Json::Array(
                    ids.iter()
                        .filter(|id| !currencies.iter().any(|(a, _)| a == *id))
                        .map(Json::str)
                        .collect(),
                ),
            ),
            ("addableBlocker", Json::Null),
        ])),
        Err(_) => Ok(Json::obj([
            ("currencies", list),
            ("addable", Json::Null),
            ("addableBlocker", Json::str("bank.account_currencies_unset")),
        ])),
    }
}

fn asset_unknown(id: &str) -> Refusal {
    refuse(
        "bank.asset_unknown",
        format!("{id} is not a currency an account can hold"),
    )
}

pub fn currencies_add(
    pool: &Store,
    money: &Money<'_>,
    owner_list: Option<&str>,
    user_id: &str,
    asset: &str,
) -> Result<Json, Refusal> {
    let id = service_kit::money::js_trim(asset).to_uppercase();
    if !allowed(owner_list)?.contains(&id) {
        return Err(asset_unknown(&id));
    }
    if let Some(p) = money.held(user_id) {
        p.open_currency(user_id, &id, money.now)?;
    }
    let space = with(pool, |c| {
        let s = space::ensure_primary(c, user_id, &id)?;
        space::restore_currency(c, user_id, &id)?;
        Ok(s)
    })?;
    Ok(currency(&id, &space.id, money.balance_of(&space)?))
}

fn registry_unreadable() -> Refusal {
    refuse(
        "bank.asset_registry_unavailable",
        "The list of supported assets and networks could not be read. Try again shortly",
    )
}

fn view_asset(a: &Json) -> Option<Json> {
    let s = |k: &str| match a.get(k) {
        Some(Json::String(v)) => Some(Json::str(v.clone())),
        _ => None,
    };
    let Some(Json::Array(networks)) = a.get("networks") else {
        return None;
    };
    let networks: Option<Vec<Json>> = networks
        .iter()
        .map(|n| {
            let ns = |k: &str| match n.get(k) {
                Some(Json::String(v)) => Some(Json::str(v.clone())),
                _ => None,
            };
            let links = match n.get("links") {
                None | Some(Json::Null) => Vec::new(),
                Some(Json::Array(l)) => l
                    .iter()
                    .map(|x| match (x.get("label"), x.get("url")) {
                        (Some(Json::String(label)), Some(Json::String(url))) => Some(Json::obj([
                            ("label", Json::str(label.clone())),
                            ("url", Json::str(url.clone())),
                        ])),
                        _ => None,
                    })
                    .collect::<Option<Vec<_>>>()?,
                Some(_) => return None,
            };
            Some(Json::obj([
                ("networkId", ns("networkId")?),
                ("label", ns("label")?),
                (
                    "contract",
                    match n.get("contract") {
                        None | Some(Json::Null) => Json::Null,
                        Some(Json::String(c)) => Json::str(c.clone()),
                        Some(_) => return None,
                    },
                ),
                ("links", Json::Array(links)),
            ]))
        })
        .collect();
    let precision = match a.get("precision") {
        Some(Json::Number(p)) if p.fract() == 0.0 && *p >= 0.0 => Json::Number(*p),
        _ => return None,
    };
    let Some(Json::Array(actions)) = a.get("allowedActions") else {
        return None;
    };
    Some(Json::obj([
        ("assetId", s("id")?),
        ("kind", s("kind")?),
        ("precision", precision),
        ("networks", Json::Array(networks?)),
        (
            "defaultNetworkId",
            match a.get("defaultNetworkId") {
                Some(Json::Null) => Json::Null,
                Some(Json::String(d)) => Json::str(d.clone()),
                _ => return None,
            },
        ),
        ("allowedActions", Json::Array(actions.clone())),
        ("state", s("state")?),
    ]))
}

pub fn assets_list(ledger: &dyn Ledger) -> Result<Json, Refusal> {
    let rows = ledger.assets().map_err(|_| registry_unreadable())?;
    let assets: Option<Vec<Json>> = rows.iter().map(view_asset).collect();
    Ok(Json::obj([(
        "assets",
        Json::Array(assets.ok_or_else(registry_unreadable)?),
    )]))
}

fn hold_view(h: &crate::partner::desks::PurchaseHold) -> Vec<(String, Json)> {
    vec![
        ("id".to_owned(), Json::str(h.id.clone())),
        ("assetId".to_owned(), Json::str(h.asset_id.clone())),
        ("amount".to_owned(), Json::str(format_amount(h.amount))),
        ("paidBy".to_owned(), Json::str(h.paid_by.clone())),
        ("releaseAt".to_owned(), Json::str(h.release_at.iso())),
    ]
}

/// What had come into Spending and left it at each of the moments that were asked for, in that order.
pub fn partner_past(money: &Money<'_>, user_id: &str, input: &Value) -> Result<Json, Refusal> {
    let Some(p) = money.held(user_id) else {
        return Ok(Json::obj([("held", Json::Bool(false))]));
    };
    let moments: Vec<Instant> = input
        .get("at")
        .as_array()
        .unwrap_or_default()
        .iter()
        .filter_map(|at| at.as_str().and_then(|text| zod_datetime(text, false)))
        .collect();
    let passed = p.passed_until(user_id, &moments)?;
    Ok(crate::partner::past::view(&moments, &passed))
}

pub fn partner_holds(money: &Money<'_>, user_id: &str) -> Result<Json, Refusal> {
    let Some(p) = money.held(user_id) else {
        return Ok(Json::obj([("held", Json::Bool(false))]));
    };
    let report = p.purchase_holds(user_id, money.now)?;
    let balances = p.balances(user_id, money.now);
    let holds = report.as_ref().map(|r| r.holds.clone()).unwrap_or_default();
    let rows = balances
        .iter()
        .filter(|b| b.account.space_id.is_none())
        .map(|b| {
            let known = match (b.amount, b.as_of) {
                (Some(a), Some(_)) => Some(a),
                _ => None,
            };
            let back: Option<Amount> = report.as_ref().map(|_| {
                holds
                    .iter()
                    .filter(|h| h.asset_id == b.account.asset_id)
                    .map(|h| h.amount)
                    .sum()
            });
            let withdrawable = match (known, back) {
                (Some(k), Some(bk)) => {
                    Json::str(format_amount(if k > bk { k - bk } else { Amount::ZERO }))
                }
                _ => Json::Null,
            };
            Json::obj([
                ("assetId", Json::str(b.account.asset_id.clone())),
                (
                    "balance",
                    known.map_or(Json::Null, |k| Json::str(format_amount(k))),
                ),
                (
                    "balanceAsOf",
                    b.as_of.map_or(Json::Null, |t| Json::str(t.iso())),
                ),
                (
                    "heldBack",
                    back.map_or(Json::Null, |v| Json::str(format_amount(v))),
                ),
                ("withdrawable", withdrawable),
            ])
        })
        .collect();
    // Unread, or without an account that this limit is about, nothing is said of it: a zero would be a no to money that can go.
    let dollars = balances
        .iter()
        .any(|b| b.account.space_id.is_none() && b.account.asset_id == "USDC");
    let day = match p.day_room(user_id, money.now) {
        Ok(left) if dollars => Json::obj([
            ("left", Json::str(format_amount(left))),
            ("everything", Json::Bool(p.shares_its_day())),
        ]),
        _ => Json::Null,
    };
    Ok(Json::obj([
        ("held", Json::Bool(true)),
        ("day", day),
        ("label", Json::str(p.label())),
        ("reported", Json::Bool(report.is_some())),
        (
            "asOf",
            report
                .as_ref()
                .map_or(Json::Null, |r| Json::str(r.as_of.iso())),
        ),
        ("balances", Json::Array(rows)),
        (
            "holds",
            Json::Array(holds.iter().map(|h| Json::Object(hold_view(h))).collect()),
        ),
        (
            "released",
            Json::Array(
                report
                    .as_ref()
                    .map(|r| {
                        r.released
                            .iter()
                            .map(|h| {
                                let mut f = hold_view(h);
                                f.push((
                                    "releasedAt".to_owned(),
                                    Json::str(h.released_at.unwrap_or(h.release_at).iso()),
                                ));
                                Json::Object(f)
                            })
                            .collect()
                    })
                    .unwrap_or_default(),
            ),
        ),
    ]))
}
