use service_kit::json::Json;
use service_kit::money::{format_amount, parse_amount};
use service_kit::schema::Value;
use service_kit::time::{Instant, js_date};
use service_kit::trpc::TrpcError;

use super::Wiring;
use super::home;
use super::shared::{self, InviteAsk, Ports};
use super::space::{self, Money, NewSpace, Space, with};
use crate::db::Store;
use crate::door::Ctx;
use crate::errors::{Refusal, to_trpc};
use crate::partner::refuse;
use crate::partner::router::Wiring as PartnerWiring;

/// What open purchases hold, as a pot of its own.
const CARD_HOLDS: &str = "card-holds:";

fn feature_words(feature: &str) -> &'static str {
    match feature {
        "currencies" => "currency accounts",
        "spaces" => "spaces",
        "pots" => "pots",
        "phone_wallet" => "adding a card to a phone wallet",
        "cash_leg" => "cash through a coin in Convert",
        _ => "joint accounts and shared pots",
    }
}

pub fn offers(partner: &PartnerWiring, user_id: &str, feature: &str) -> Result<(), Refusal> {
    let Some(p) = partner.partner.as_ref() else {
        return Ok(());
    };
    let now = p.switches(user_id);
    if now.down {
        return Err(refuse(
            "bank.partner_unavailable",
            "The partner bank is not answering. Nothing was sent or changed.",
        ));
    }
    if now.not_offered.iter().any(|f| f == feature) {
        return Err(refuse(
            "bank.not_offered_by_partner",
            format!(
                "Not offered by the partner: {}. Nothing was sent or changed.",
                feature_words(feature)
            ),
        ));
    }
    Ok(())
}

fn assert_self(user_id: &str, owner: &str) -> Result<(), Refusal> {
    if user_id == owner {
        return Ok(());
    }
    Err(Refusal::Trpc(TrpcError::plain(
        "FORBIDDEN",
        "This account belongs to another user",
    )))
}

fn text<'v>(v: &'v Value, key: &str) -> &'v str {
    v.get(key).as_str().unwrap_or_default()
}

fn opt_text<'v>(v: &'v Value, key: &str) -> Option<&'v str> {
    v.get(key).as_str()
}

fn date(v: &Value, key: &str) -> Result<Instant, Refusal> {
    js_date(text(v, key)).ok_or_else(|| Refusal::Other(format!("{key} is no date")))
}

fn amount_of(s: &str) -> Result<service_kit::money::Amount, Refusal> {
    parse_amount(s).map_err(Refusal::Other)
}

fn iso(t: Option<Instant>) -> Json {
    t.map_or(Json::Null, |t| Json::str(t.iso()))
}

fn pot_state(s: &Space, now: Instant) -> Vec<(String, Json)> {
    let end = space::lock_end(s.locked_until, s.unlocks_at, now);
    let waiting = end.is_some() && s.unlocks_at.is_some();
    vec![
        (
            "goalTarget".to_owned(),
            s.goal_target
                .map_or(Json::Null, |g| Json::str(format_amount(g))),
        ),
        (
            "lockedUntil".to_owned(),
            if s.unlocks_at.is_some() && !waiting {
                Json::Null
            } else {
                iso(s.locked_until)
            },
        ),
        (
            "unlocksAt".to_owned(),
            if waiting {
                iso(s.unlocks_at)
            } else {
                Json::Null
            },
        ),
        (
            "unlockRequestedAt".to_owned(),
            if waiting {
                iso(s.unlock_requested_at)
            } else {
                Json::Null
            },
        ),
    ]
}

fn pot_out(s: &Space, now: Instant) -> Json {
    let mut f = vec![("id".to_owned(), Json::str(s.id.clone()))];
    f.extend(pot_state(s, now));
    Json::Object(f)
}

fn spaces_list(
    store: &Store,
    money: &Money<'_>,
    user_id: &str,
    input: &Value,
) -> Result<Json, Refusal> {
    let page = space::spaces_list_limit(input.get("limit").as_number())?;
    let asset = opt_text(input, "assetId");
    let partner = money.held(user_id);
    // Fetch user ledger balances once and reuse for both ensure_held_primaries and every primary space,
    // eliminating 1 + N sequential /trpc/balance round trips to svc-ledger.
    let ledger_user_balances = if partner.is_some() {
        space::ensure_held_primaries(store, money, user_id, asset);
        None
    } else {
        let fetched = money.ledger.balances("user", user_id);
        let held = match &fetched {
            Ok(rows) => Ok(rows
                .iter()
                .filter(|b| {
                    b.kind == "available"
                        && b.amount > service_kit::money::Amount::ZERO
                        && asset.is_none_or(|a| a == b.asset_id)
                })
                .map(|b| (b.asset_id.clone(), b.amount))
                .collect()),
            Err(err) => Err(Refusal::Other(err.clone())),
        };
        space::ensure_held_primaries_result(store, user_id, held);
        Some(fetched)
    };
    let mut spaces = space::list(store, money, user_id, asset, page)?;
    let (mut reports, on_cards) = match &partner {
        Some(p) => p.balances_and_cards(user_id, money.now)?,
        None => Default::default(),
    };
    // What an open purchase holds is still the owner's money, as much as a reserve below. Until a shop collects it, it is in their total.
    for (asset_id, amount) in on_cards {
        let main = reports
            .iter()
            .find(|b| b.account.space_id.is_none() && b.account.asset_id == asset_id);
        let Some(main) = main.filter(|_| asset.is_none_or(|a| a == asset_id)) else {
            continue;
        };
        let mut held = main.clone();
        let id = format!("{CARD_HOLDS}{asset_id}");
        held.account.space_id = Some(id.clone());
        held.amount = main.amount.map(|_| amount);
        reports.push(held);
        spaces.push(Space {
            id,
            user_id: user_id.to_owned(),
            asset_id,
            kind: "named".to_owned(),
            name: "Held for card purchases".to_owned(),
            goal_target: None,
            locked_until: None,
            unlock_requested_at: None,
            unlocks_at: None,
            archived_at: None,
        });
    }
    // A reserve is still the owner's money. Like funded archived spaces,
    // include it even when the ordinary page is full. Use the same partner
    // snapshot as the primary. No editable space or second balance is created.
    for report in &reports {
        let account = &report.account;
        let Some(id) = account
            .space_id
            .as_ref()
            .filter(|_| crate::partner::door::set_aside_for(account).is_some())
        else {
            continue;
        };
        if account.user_id == user_id
            && asset.is_none_or(|wanted| wanted == account.asset_id)
            && report.amount != Some(service_kit::money::Amount::ZERO)
        {
            spaces.push(Space {
                id: id.clone(),
                user_id: user_id.to_owned(),
                asset_id: account.asset_id.clone(),
                kind: "named".to_owned(),
                name: "Set aside for a bill".to_owned(),
                goal_target: None,
                locked_until: None,
                unlock_requested_at: None,
                unlocks_at: None,
                archived_at: None,
            });
        }
    }
    let primary_balances: Option<
        Result<std::collections::HashMap<&str, service_kit::money::Amount>, &str>,
    > = ledger_user_balances.as_ref().map(|res| match res {
        Ok(rows) => {
            let mut by_asset = std::collections::HashMap::with_capacity(rows.len());
            for b in rows {
                if b.kind == "available" && b.purpose.is_empty() {
                    by_asset.insert(b.asset_id.as_str(), b.amount);
                }
            }
            Ok(by_asset)
        }
        Err(err) => Err(err.as_str()),
    });
    let sub_spaces: Vec<(usize, &space::Space)> = if partner.is_none() {
        spaces
            .iter()
            .enumerate()
            .filter(|(_, s)| !s.primary())
            .collect()
    } else {
        Vec::new()
    };
    let mut sub_balances: std::collections::HashMap<usize, service_kit::money::Amount> =
        std::collections::HashMap::with_capacity(sub_spaces.len());
    if !matches!(primary_balances, Some(Err(_))) && sub_spaces.len() > 1 {
        const MAX_SPACE_BALANCE_WORKERS: usize = 8;
        let workers = sub_spaces.len().min(MAX_SPACE_BALANCE_WORKERS);
        let chunk_size = sub_spaces.len().div_ceil(workers);
        let fetched: Vec<Vec<(usize, Result<service_kit::money::Amount, Refusal>)>> =
            std::thread::scope(|scope| {
                let handles: Vec<_> = sub_spaces
                    .chunks(chunk_size)
                    .map(|chunk| {
                        scope.spawn(move || {
                            chunk
                                .iter()
                                .map(|&(idx, s)| (idx, money.balance_of(s)))
                                .collect::<Vec<_>>()
                        })
                    })
                    .collect();
                handles
                    .into_iter()
                    .map(|h| {
                        h.join().unwrap_or_else(|_| {
                            vec![(
                                0,
                                Err(Refusal::Other(
                                    "sub-account balance worker panicked".to_owned(),
                                )),
                            )]
                        })
                    })
                    .collect()
            });
        for chunk in fetched {
            for (idx, res) in chunk {
                sub_balances.insert(idx, res?);
            }
        }
    } else if !matches!(primary_balances, Some(Err(_)))
        && let Some(&(idx, s)) = sub_spaces.first()
    {
        sub_balances.insert(idx, money.balance_of(s)?);
    }

    let mut views = Vec::with_capacity(spaces.len());
    for (idx, s) in spaces.into_iter().enumerate() {
        let (balance, held_at) = if let Some(p) = &partner {
            let f = space::held_figure(p, &reports, &s, money.now)?;
            let figure = format_amount(f.amount);
            let held = Json::obj([
                ("label", Json::str(f.label)),
                ("asOf", Json::str(f.as_of.iso())),
                (
                    "figure",
                    Json::obj([
                        ("state", Json::str(if f.stale { "stale" } else { "known" })),
                        ("source", Json::str(f.label)),
                        ("amount", Json::str(figure.clone())),
                        ("asOf", Json::str(f.as_of.iso())),
                        ("staleAfterMs", Json::int(crate::partner::STALE_AFTER_MS)),
                        ("reason", Json::Null),
                    ]),
                ),
            ]);
            (figure, Some(held))
        } else if s.primary() {
            let amount = match &primary_balances {
                Some(Ok(map)) => map
                    .get(s.asset_id.as_str())
                    .copied()
                    .unwrap_or(service_kit::money::Amount::ZERO),
                Some(Err(err)) => return Err(Refusal::Other((*err).to_owned())),
                None => money.balance_of(&s)?,
            };
            (format_amount(amount), None)
        } else {
            let amount = match sub_balances.get(&idx) {
                Some(&v) => v,
                None => money.balance_of(&s)?,
            };
            (format_amount(amount), None)
        };
        views.push((s, balance, held_at));
    }
    let bills = space::bills_pots(store, user_id)?;
    let reasons = set_aside(store, user_id, views.iter().map(|(s, ..)| s.id.as_str()))?;
    let now = money.now;
    Ok(Json::Array(
        views
            .into_iter()
            .map(|(s, balance, held_at)| {
                let mut f = vec![
                    ("id".to_owned(), Json::str(s.id.clone())),
                    ("assetId".to_owned(), Json::str(s.asset_id.clone())),
                    ("kind".to_owned(), Json::str(s.kind.clone())),
                    ("name".to_owned(), Json::str(s.name.clone())),
                ];
                f.extend(pot_state(&s, now));
                f.push((
                    "billsPot".to_owned(),
                    bills
                        .iter()
                        .find(|b| b.space_id == s.id)
                        .map_or(Json::Null, |b| {
                            Json::obj([("fallback", Json::Bool(b.fallback))])
                        }),
                ));
                f.push(("balance".to_owned(), Json::str(balance)));
                f.push((
                    "ledgerAccount".to_owned(),
                    if held_at.is_some() {
                        Json::Null
                    } else {
                        s.ledger_account().json()
                    },
                ));
                f.push(("heldAt".to_owned(), held_at.unwrap_or(Json::Null)));
                if let Some(why) = reasons.get(&s.id) {
                    f.push(("setAside".to_owned(), why.clone()));
                }
                Json::Object(f)
            })
            .collect(),
    ))
}

/// What the money in a pot waits for, by the pot's id: a bill with its own name and day, or the shops of open purchases. The owner set it
/// aside or paid with it, so no screen may say that the bank keeps it back.
fn set_aside<'a>(
    store: &Store,
    user_id: &str,
    pots: impl Iterator<Item = &'a str>,
) -> Result<std::collections::HashMap<String, Json>, Refusal> {
    let mut all = std::collections::HashMap::new();
    let mut bills = Vec::new();
    for pot in pots {
        if pot.starts_with(CARD_HOLDS) {
            all.insert(pot.to_owned(), Json::obj([("for", Json::str("card"))]));
        } else if let Some(bill) = crate::partner::door::pot_for(pot) {
            bills.push((pot.to_owned(), bill.to_owned()));
        }
    }
    if bills.is_empty() {
        return Ok(all);
    }
    let ids: Vec<&str> = bills.iter().map(|(_, bill)| bill.as_str()).collect();
    let rows = with(store, |c| {
        c.query(
            "SELECT id::text, label, (extract(epoch FROM due_at) * 1000)::bigint FROM bank.dated_bills \
             WHERE user_id = $1 AND id::text = ANY($2)",
            &[&user_id, &ids],
        )
        .map_err(|e| space::pg(&e))
    })?;
    let named: std::collections::HashMap<String, (String, i64)> = rows
        .iter()
        .map(|r| (r.get(0), (r.get(1), r.get(2))))
        .collect();
    for (pot, bill) in bills {
        let mut why = vec![("for".to_owned(), Json::str("bill"))];
        if let Some((name, due)) = named.get(&bill) {
            why.push(("name".to_owned(), Json::str(name.clone())));
            why.push(("dueAt".to_owned(), Json::str(Instant(*due).iso())));
        }
        all.insert(pot, Json::Object(why));
    }
    Ok(all)
}

fn owned(store: &Store, user_id: &str, space_id: &str) -> Result<Space, Refusal> {
    let s = with(store, |c| space::get(c, space_id))?;
    assert_self(user_id, &s.user_id)?;
    Ok(s)
}

pub fn serves(path: &str) -> bool {
    matches!(
        path.split_once('.').map_or(path, |(a, _)| a),
        "spaces" | "sharedPots" | "currencies" | "assets"
    ) || matches!(path, "partnerHolds" | "partnerPast" | "spendingDay")
}

pub fn answer(
    w: &Wiring,
    partner: &PartnerWiring,
    store: &Store,
    lock: &dyn crate::transfers::ports::SecurityLock,
    ctx: &Ctx<'_>,
    freeze_card: &dyn Fn(&str, &str) -> Result<Json, Refusal>,
) -> Option<Result<Option<Json>, TrpcError>> {
    if !serves(ctx.call.path) {
        return None;
    }
    let user = ctx
        .principal
        .map(|p| p.user_id.as_str())
        .unwrap_or_default();
    let input = &ctx.input;
    let now = ctx.now;
    let custody = partner.custody(store, lock);
    let money = Money {
        ledger: w.ledger.as_ref(),
        custody: &custody,
        now,
    };
    let ports = Ports {
        directory: w.directory.as_ref(),
        lookups: &w.lookups,
        terms: &w.terms,
    };
    let t = &w.tables;
    let profile = || opt_text(input, "profile");
    let out: Result<Json, Refusal> = (|| match ctx.call.path {
        "spaces.list" => spaces_list(store, &money, user, input),
        "spaces.unnamed" => Ok(Json::Array(
            space::unnamed_assets(store, &money, user)?
                .into_iter()
                .map(|(a, b)| {
                    Json::obj([
                        ("assetId", Json::str(a)),
                        ("balance", Json::str(format_amount(b))),
                    ])
                })
                .collect(),
        )),
        "spaces.create" => {
            offers(partner, user, "spaces")?;
            let goal = opt_text(input, "goalTarget").map(amount_of).transpose()?;
            let locked = match opt_text(input, "lockedUntil") {
                Some(_) => Some(date(input, "lockedUntil")?),
                None => None,
            };
            let s = space::create_within_limit(
                store,
                &w.rules,
                &NewSpace {
                    user_id: user,
                    asset_id: text(input, "assetId"),
                    name: text(input, "name"),
                    goal_target: goal,
                    locked_until: locked,
                },
            )?;
            Ok(Json::obj([
                ("id", Json::str(s.id)),
                ("name", Json::str(s.name)),
            ]))
        }
        "spaces.archive" => {
            offers(partner, user, "spaces")?;
            let id = text(input, "spaceId");
            owned(store, user, id)?;
            space::archive(store, id)?;
            Ok(Json::obj([("archived", Json::Bool(true))]))
        }
        "spaces.setGoal" => {
            offers(partner, user, "pots")?;
            let goal = opt_text(input, "goalTarget").map(amount_of).transpose()?;
            Ok(pot_out(
                &space::set_goal(store, text(input, "spaceId"), user, goal)?,
                now,
            ))
        }
        "spaces.setLock" => {
            offers(partner, user, "pots")?;
            let until = date(input, "lockedUntil")?;
            Ok(pot_out(
                &space::set_lock(store, &w.rules, text(input, "spaceId"), user, until, now)?,
                now,
            ))
        }
        "spaces.requestUnlock" => {
            offers(partner, user, "pots")?;
            Ok(pot_out(
                &space::request_unlock(store, &w.rules, text(input, "spaceId"), user, now)?,
                now,
            ))
        }
        "spaces.cancelUnlock" => {
            offers(partner, user, "pots")?;
            Ok(pot_out(
                &space::cancel_unlock(store, text(input, "spaceId"), user, now)?,
                now,
            ))
        }
        "spaces.setBillsPot" => {
            offers(partner, user, "pots")?;
            let fallback = matches!(input.get("fallback"), Value::Bool(true));
            let pot = space::set_bills_pot(store, user, text(input, "spaceId"), fallback)?;
            Ok(Json::obj([
                ("spaceId", Json::str(pot.space_id)),
                ("assetId", Json::str(pot.asset_id)),
                ("fallback", Json::Bool(pot.fallback)),
            ]))
        }
        "spaces.clearBillsPot" => {
            offers(partner, user, "pots")?;
            let id = text(input, "spaceId");
            space::clear_bills_pot(store, user, id)?;
            Ok(Json::obj([
                ("spaceId", Json::str(id)),
                ("billsPot", Json::Null),
            ]))
        }
        "spaces.ownedAccounts" => Ok(Json::obj([(
            "spaces",
            Json::Array(
                space::all_named_spaces(store, text(input, "userId"))?
                    .into_iter()
                    .map(|s| {
                        Json::obj([
                            ("spaceId", Json::str(s.id)),
                            ("assetId", Json::str(s.asset_id)),
                            ("name", Json::str(s.name)),
                            ("archived", Json::Bool(s.archived_at.is_some())),
                        ])
                    })
                    .collect(),
            ),
        )])),
        "sharedPots.list" => {
            shared::overview(store, &ports, &money, user, input.get("limit").as_number())
        }
        "sharedPots.invite" => {
            offers(partner, user, "joint")?;
            shared::invite(
                store,
                &ports,
                &InviteAsk {
                    invite_id: text(input, "inviteId"),
                    owner: user,
                    space_id: text(input, "spaceId"),
                    handle: text(input, "handle"),
                    email: text(input, "email"),
                    role: text(input, "role"),
                },
                now,
            )
        }
        "sharedPots.cancelInvite" => {
            offers(partner, user, "joint")?;
            shared::cancel_invite(store, text(input, "inviteId"), user)
        }
        "sharedPots.accept" => {
            offers(partner, user, "joint")?;
            shared::accept(store, &w.terms, text(input, "inviteId"), user)
        }
        "sharedPots.decline" => {
            offers(partner, user, "joint")?;
            shared::decline(store, text(input, "inviteId"), user)
        }
        "sharedPots.leave" => {
            offers(partner, user, "joint")?;
            shared::leave(store, text(input, "spaceId"), user)
        }
        "sharedPots.remove" => {
            offers(partner, user, "joint")?;
            shared::remove(store, text(input, "spaceId"), user, text(input, "userId"))
        }
        "sharedPots.linkCard" => {
            offers(partner, user, "joint")?;
            shared::link_card(
                store,
                &w.terms,
                text(input, "spaceId"),
                user,
                text(input, "cardId"),
            )
        }
        "sharedPots.unlinkCard" => {
            offers(partner, user, "joint")?;
            shared::unlink_card(store, text(input, "spaceId"), user)
        }
        "sharedPots.freezeCard" => {
            let card_id = shared::card_to_freeze(store, &w.terms, text(input, "spaceId"), user)?;
            freeze_card(&card_id, user)
        }
        "sharedPots.activity" => shared::activity(
            store,
            &ports,
            text(input, "spaceId"),
            user,
            input.get("limit").as_number(),
            opt_text(input, "before"),
        ),
        "currencies.list" => {
            home::personal_only(store, user, profile())?;
            home::currencies_list(store, &money, t.currencies.as_deref(), user)
        }
        "currencies.add" => {
            offers(partner, user, "currencies")?;
            home::personal_only(store, user, profile())?;
            home::currencies_add(
                store,
                &money,
                t.currencies.as_deref(),
                user,
                text(input, "assetId"),
            )
        }
        "partnerHolds" => home::partner_holds(&money, user),
        "spendingDay" => money
            .held(user)
            .ok_or_else(crate::partner::partner_down)?
            .spending_day(user, text(input, "day"), now),
        "partnerPast" => home::partner_past(&money, user, input),
        "assets.list" => home::assets_list(w.ledger.as_ref()),
        other => Err(Refusal::Trpc(TrpcError::plain(
            "INTERNAL_SERVER_ERROR",
            format!("svc-bank in Rust: {other} is in no ported call of the spaces slice"),
        ))),
    })();
    Some(out.map(Some).map_err(|r| {
        to_trpc(r, || {
            service_kit::approvals::random_uuid().unwrap_or_default()
        })
    }))
}
