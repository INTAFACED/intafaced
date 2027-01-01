pub mod bills;
pub mod realised;
mod weekly;

use postgres::GenericClient;
use service_kit::json::Json;
use service_kit::money::{Amount, format_amount, parse_amount};
use service_kit::schema::Value;
use service_kit::server::Response;
use service_kit::time::Instant;

use super::Deps;
use crate::door::Ctx;
use crate::door::jobs::{job_failed, ok};
use crate::errors::Refusal;
use crate::partner::pay_in::{self, ASSET as PAY_IN_ASSET};
use crate::partner::refuse;
use crate::spaces::space::{at, in_tx, pg, with};
use realised::{Read, RealisedSource};

#[derive(Default)]
pub struct Wiring {
    pub realised: Option<Box<dyn RealisedSource>>,
    /// Where a payday goes from now on: into the person's own wallet, or to Spending.
    pub to_wallet: bool,
}

impl Wiring {
    pub fn none() -> Wiring {
        Wiring::default()
    }
}

pub const WEEKDAYS: [&str; 7] = [
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
    "sunday",
];
pub const BEGINNING: Instant = Instant(1_577_836_800_000);
const DAY_MS: i64 = 86_400_000;
pub const RUN_DUE: &str = "/internal/jobs/pay-yourself/run-due";

pub fn next_weekday(weekday: i64, now: Instant) -> Instant {
    let day = now.0.div_euclid(DAY_MS);
    let today = (day + 3).rem_euclid(7) + 1;
    let mut ahead = (weekday - today).rem_euclid(7);
    if ahead == 0 {
        ahead = 7;
    }
    Instant((day + ahead) * DAY_MS)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Move {
    pub id: String,
    pub user_id: String,
    pub move_key: String,
    pub source: String,
    pub asset_id: String,
    pub amount: Amount,
    pub status: String,
    pub owner: Option<String>,
    pub venue_nonce: Option<String>,
    pub window_from: Option<Instant>,
    pub window_to: Option<Instant>,
    pub prepared_at: Instant,
    pub sent_at: Option<Instant>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rule {
    pub id: String,
    pub user_id: String,
    pub weekday: i64,
    pub asset_id: String,
    pub cap: Amount,
    pub earnings: String,
    pub counted_from: Option<Instant>,
    pub earning_owner: Option<String>,
    pub rewarded_high: Amount,
    pub created_at: Instant,
    pub last_run_at: Option<Instant>,
    pub next_run_at: Instant,
}

fn ms(col: &str) -> String {
    format!("floor(extract(epoch from {col}) * 1000)::int8")
}

fn move_cols() -> String {
    format!(
        "id::text, user_id, move_key, source, asset_id, amount::text, CASE WHEN status='prepared' AND skipped_at IS NOT NULL THEN 'skipped' ELSE status END, owner, venue_nonce, {}, {}, {}, {}",
        ms("window_from"),
        ms("window_to"),
        ms("prepared_at"),
        ms("sent_at")
    )
}

fn rule_cols() -> String {
    format!(
        "id::text, user_id, weekday::int8, asset_id, cap::text, {}, {}, {}, earnings, {}, earning_owner, rewarded_high::text",
        ms("created_at"),
        ms("last_run_at"),
        ms("next_run_at"),
        ms("counted_from")
    )
}

fn amount_of(text: &str) -> Result<Amount, Refusal> {
    parse_amount(text).map_err(Refusal::Other)
}

fn move_of(r: &postgres::Row) -> Result<Move, Refusal> {
    let at = |i: usize| -> Result<Option<Instant>, Refusal> {
        Ok(r.try_get::<_, Option<i64>>(i)
            .map_err(|e| pg(&e))?
            .map(Instant))
    };
    let text = |i: usize| -> Result<String, Refusal> { r.try_get(i).map_err(|e| pg(&e)) };
    let opt = |i: usize| -> Result<Option<String>, Refusal> { r.try_get(i).map_err(|e| pg(&e)) };
    Ok(Move {
        id: text(0)?,
        user_id: text(1)?,
        move_key: text(2)?,
        source: text(3)?,
        asset_id: text(4)?,
        amount: amount_of(&text(5)?)?,
        status: text(6)?,
        owner: opt(7)?,
        venue_nonce: opt(8)?,
        window_from: at(9)?,
        window_to: at(10)?,
        prepared_at: at(11)?.ok_or_else(|| Refusal::Other("prepared_at is null".to_owned()))?,
        sent_at: at(12)?,
    })
}

fn rule_of(r: &postgres::Row) -> Result<Rule, Refusal> {
    let at = |i: usize| -> Result<Option<Instant>, Refusal> {
        Ok(r.try_get::<_, Option<i64>>(i)
            .map_err(|e| pg(&e))?
            .map(Instant))
    };
    let text = |i: usize| -> Result<String, Refusal> { r.try_get(i).map_err(|e| pg(&e)) };
    let null = |what: &str| Refusal::Other(format!("{what} is null"));
    Ok(Rule {
        id: text(0)?,
        user_id: text(1)?,
        weekday: r.try_get(2).map_err(|e| pg(&e))?,
        asset_id: text(3)?,
        cap: amount_of(&text(4)?)?,
        earnings: text(8)?,
        counted_from: at(9)?,
        earning_owner: r.try_get(10).map_err(|e| pg(&e))?,
        rewarded_high: amount_of(&text(11)?)?,
        created_at: at(5)?.ok_or_else(|| null("created_at"))?,
        last_run_at: at(6)?,
        next_run_at: at(7)?.ok_or_else(|| null("next_run_at"))?,
    })
}

fn iso_or_null(t: Option<Instant>) -> Json {
    t.map_or(Json::Null, |t| Json::str(t.iso()))
}

fn opt_str(s: Option<&String>) -> Json {
    s.map_or(Json::Null, |s| Json::str(s.clone()))
}

impl Move {
    pub fn json(&self) -> Json {
        Json::obj([
            ("id", Json::str(self.id.clone())),
            ("moveKey", Json::str(self.move_key.clone())),
            ("source", Json::str(self.source.clone())),
            ("assetId", Json::str(self.asset_id.clone())),
            ("amount", Json::str(format_amount(self.amount))),
            ("status", Json::str(self.status.clone())),
            ("owner", opt_str(self.owner.as_ref())),
            ("venueNonce", opt_str(self.venue_nonce.as_ref())),
            ("windowFrom", iso_or_null(self.window_from)),
            ("windowTo", iso_or_null(self.window_to)),
            ("preparedAt", Json::str(self.prepared_at.iso())),
            ("sentAt", iso_or_null(self.sent_at)),
        ])
    }
}

impl Rule {
    pub fn json(&self) -> Json {
        let weekday = usize::try_from(self.weekday - 1)
            .ok()
            .and_then(|i| WEEKDAYS.get(i))
            .copied()
            .unwrap_or_default();
        Json::obj([
            ("id", Json::str(self.id.clone())),
            ("weekday", Json::str(weekday)),
            ("assetId", Json::str(self.asset_id.clone())),
            ("cap", Json::str(format_amount(self.cap))),
            ("earnings", Json::str(self.earnings.clone())),
            ("earningOwner", opt_str(self.earning_owner.as_ref())),
            ("rewardedHigh", Json::str(format_amount(self.rewarded_high))),
            ("lastRunAt", iso_or_null(self.last_run_at)),
            ("nextRunAt", Json::str(self.next_run_at.iso())),
        ])
    }
}

fn unset() -> Refusal {
    refuse(
        "bank.pay_in_unset",
        "No partner pay-in a venue can withdraw to is wired, so nothing can be paid to the partner account.",
    )
}

fn validation(message: &str) -> Refusal {
    refuse("bank.validation_failed", message)
}

pub fn moves(c: &mut impl GenericClient, user_id: &str) -> Result<Vec<Move>, Refusal> {
    c.query(
        &format!(
            "SELECT {} FROM bank.pay_yourself_moves WHERE user_id = $1 ORDER BY prepared_at DESC, id LIMIT 50",
            move_cols()
        ),
        &[&user_id],
    )
    .map_err(|e| pg(&e))?
    .iter()
    .map(move_of)
    .collect()
}

pub fn rule(c: &mut impl GenericClient, user_id: &str) -> Result<Option<Rule>, Refusal> {
    c.query(
        &format!(
            "SELECT {} FROM bank.pay_yourself_rules WHERE user_id = $1",
            rule_cols()
        ),
        &[&user_id],
    )
    .map_err(|e| pg(&e))?
    .first()
    .map(rule_of)
    .transpose()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Since {
    Read {
        since: Instant,
        as_of: Instant,
        amount: Amount,
        owner: Option<String>,
    },
    Unread(String),
}

fn realised_since(
    d: &Deps<'_>,
    user_id: &str,
    since: Instant,
    until: Option<Instant>,
) -> Result<Since, Refusal> {
    let Some(source) = d.w.pay_yourself.realised.as_ref() else {
        return Ok(Since::Unread(realised::REALISED_UNREAD.to_owned()));
    };
    Ok(
        match source.realised(user_id, PAY_IN_ASSET, since, until)? {
            Read::Unread(code) => Since::Unread(code),
            Read::Realised(r) => {
                let mut best: Option<&(String, Amount)> = None;
                for a in &r.accounts {
                    if best.is_none_or(|b| a.1 > b.1) {
                        best = Some(a);
                    }
                }
                Since::Read {
                    since,
                    as_of: r.as_of,
                    amount: r.realised,
                    owner: best.map(|b| b.0.clone()),
                }
            }
        },
    )
}

pub fn partner_fee(d: &Deps<'_>, user_id: &str) -> Json {
    let known =
        d.t.partner
            .partner
            .as_ref()
            .is_none_or(|p| p.switches(user_id).fee == "known");
    if known { Json::str("0") } else { Json::Null }
}

pub fn summary(d: &Deps<'_>, user_id: &str) -> Result<Json, Refusal> {
    let moves = with(d.store(), |c| moves(c, user_id))?;
    let since = moves
        .iter()
        .find(|m| m.status == "sent")
        .and_then(|m| m.sent_at)
        .unwrap_or(BEGINNING);
    let rail = d.t.partner.pay_in.as_ref();
    let pay_in = match rail {
        None => Json::obj([("unset", Json::str("bank.pay_in_unset"))]),
        Some(r) => Json::obj([
            ("label", Json::str("TEST")),
            (
                "chainId",
                Json::int(i64::try_from(r.chain_id).unwrap_or(i64::MAX)),
            ),
            ("token", Json::str(r.token.clone())),
            ("tokenDecimals", Json::int(i64::from(r.decimals))),
            ("address", Json::str(r.route(user_id))),
            ("asset", Json::str(PAY_IN_ASSET)),
            (
                "confirmations",
                Json::int(i64::try_from(pay_in::CONFIRMATIONS).unwrap_or(i64::MAX)),
            ),
        ]),
    };
    let partner_fee = partner_fee(d, user_id);
    let realised = match realised_since(d, user_id, since, None)? {
        Since::Unread(code) => Json::obj([("unread", Json::str(code))]),
        Since::Read {
            since,
            as_of,
            amount,
            owner,
        } => Json::obj([
            ("since", Json::str(since.iso())),
            ("asOf", Json::str(as_of.iso())),
            ("amount", Json::str(format_amount(amount))),
            ("owner", opt_str(owner.as_ref())),
        ]),
    };
    let credits = rail.map_or_else(Vec::new, |r| credits(d, r, user_id));
    let rule = with(d.store(), |c| rule(c, user_id))?;
    let wallets = rule.as_ref().and_then(|r| weekly::wallets(d, r));
    let unread = rule.as_ref().is_some_and(|r| {
        r.earnings != "paused"
            && d.now().0 > r.created_at.0
            && wallets
                .as_ref()
                .is_none_or(|list| r.earning_owner.as_ref().is_some_and(|w| !list.contains(w)))
    });
    // A week that can't be read right now is no reason to hold back everything else on the page.
    let early = rule
        .as_ref()
        .and_then(|r| weekly::early(d, r).ok().flatten());
    Ok(Json::obj([
        ("paydayUnread", Json::Bool(unread)),
        (
            "early",
            early.map_or(Json::Null, |amount| {
                Json::obj([("amount", Json::str(format_amount(amount)))])
            }),
        ),
        (
            "paydayWallets",
            Json::Array(
                wallets
                    .unwrap_or_default()
                    .into_iter()
                    .map(Json::str)
                    .collect(),
            ),
        ),
        ("payIn", pay_in),
        ("partnerFee", partner_fee),
        ("realised", realised),
        ("moves", Json::Array(moves.iter().map(Move::json).collect())),
        ("credits", Json::Array(credits)),
        ("bills", bills::list(d, user_id)?),
        (
            "weekly",
            Json::Bool(
                d.w.pay_yourself
                    .realised
                    .as_ref()
                    .is_some_and(|s| s.weekly_enabled()),
            ),
        ),
        (
            "paydayTo",
            Json::str(if d.w.pay_yourself.to_wallet {
                "wallet"
            } else {
                "spending"
            }),
        ),
        (
            "dollarsIn",
            Json::str(if d.w.own_moves.at_home {
                "wallet"
            } else {
                "spending"
            }),
        ),
        ("rule", rule.as_ref().map_or(Json::Null, Rule::json)),
    ]))
}

fn credits(d: &Deps<'_>, rail: &pay_in::PayInRail, user_id: &str) -> Vec<Json> {
    let (kept, head) = rail.credits(user_id);
    let held_switch =
        d.t.partner
            .partner
            .as_ref()
            .is_some_and(|p| p.switches(user_id).pay_in == "held");
    kept.iter()
        .map(|k| {
            let seen = if head >= k.block {
                head - k.block + 1
            } else {
                0
            };
            Json::obj([
                ("key", Json::str(k.key.clone())),
                ("txHash", Json::str(k.tx_hash.clone())),
                ("amount", Json::str(format_amount(k.amount))),
                ("from", Json::str(k.from.clone())),
                (
                    "status",
                    Json::str(if k.available_at.is_some() {
                        "available"
                    } else {
                        "pending"
                    }),
                ),
                ("held", Json::Bool(k.available_at.is_none() && held_switch)),
                (
                    "confirmations",
                    Json::int(i64::try_from(seen.min(pay_in::CONFIRMATIONS)).unwrap_or(i64::MAX)),
                ),
                (
                    "required",
                    Json::int(i64::try_from(pay_in::CONFIRMATIONS).unwrap_or(i64::MAX)),
                ),
                ("seenAt", Json::str(k.seen_at.iso())),
                ("availableAt", iso_or_null(k.available_at)),
            ])
        })
        .collect()
}

fn move_key_shape(key: &str) -> bool {
    let Some(rest) = key.strip_prefix("pay-yourself:") else {
        return false;
    };
    (1..=140).contains(&rest.len())
        && rest
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b':' | b'.' | b'_' | b'-'))
}

fn nonce_shape(nonce: &str) -> bool {
    (1..=80).contains(&nonce.len())
        && nonce
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b':' | b'_' | b'-'))
}

pub struct RecordInput<'a> {
    pub move_key: &'a str,
    pub owner: &'a str,
    pub nonce: &'a str,
    pub amount: Amount,
}

pub fn record(d: &Deps<'_>, user_id: &str, input: &RecordInput<'_>) -> Result<Move, Refusal> {
    if d.t.partner.pay_in.is_none() {
        return Err(unset());
    }
    let owner = input.owner.to_lowercase();
    if !move_key_shape(input.move_key)
        || !realised::lower_address(&owner)
        || !nonce_shape(input.nonce)
        || input.amount <= Amount::ZERO
    {
        return Err(validation(
            "A pay yourself move needs its key, the venue account’s owner, the venue’s nonce and an amount.",
        ));
    }
    let conflict = || {
        refuse(
            "bank.pay_yourself_conflict",
            format!(
                "A different move is already recorded under {}, so this one was not.",
                input.move_key
            ),
        )
    };
    // The browser asks us to look. It is never evidence of a completed transfer.
    // Finish the network read before taking a lock on a proposal.
    let confirmed = weekly::completed(d, user_id, input.move_key)
        .is_some_and(|r| r.owner == owner && r.nonce == input.nonce && r.amount == input.amount);
    let now = d.now();
    in_tx(d.store(), |tx| {
        let prior = tx
            .query(
                &format!(
                    "SELECT {} FROM bank.pay_yourself_moves WHERE move_key = $1 FOR UPDATE",
                    move_cols()
                ),
                &[&input.move_key],
            )
            .map_err(|e| pg(&e))?;
        if let Some(prior) = prior.first() {
            let m = move_of(prior)?;
            if m.user_id != user_id
                || !confirmed
                || input.amount > m.amount
                || m.owner.as_ref().is_some_and(|expected| expected != &owner)
            {
                return Err(conflict());
            }
            if m.status == "sent" {
                if m.amount != input.amount
                    || m.owner.as_deref() != Some(owner.as_str())
                    || m.venue_nonce.as_deref() != Some(input.nonce)
                {
                    return Err(conflict());
                }
                return Ok(m);
            }
            if !matches!(m.status.as_str(), "prepared" | "skipped")
                || m.asset_id != PAY_IN_ASSET
                || m.source != "rule"
            {
                return Err(conflict());
            }
            let rows = tx
                .query(
                    &format!(
                        "UPDATE bank.pay_yourself_moves SET status = 'sent', skipped_at=NULL, owner = $2, venue_nonce = $3, amount=$5::text::numeric, sent_at = {} \
                         WHERE id = $1::text::uuid RETURNING {}",
                        at("$4"),
                        move_cols()
                    ),
                    &[&m.id, &owner, &input.nonce, &now.0,&format_amount(input.amount)],
                )
                .map_err(|e| pg(&e))?;
            return rows
                .first()
                .map(move_of)
                .unwrap_or_else(|| Err(Refusal::Other("the move was not updated".to_owned())));
        }
        if !input.move_key.starts_with("pay-yourself:manual:") {
            return Err(refuse(
                "bank.pay_yourself_move_not_found",
                "No prepared move is held under that key.",
            ));
        }
        if !confirmed {
            return Err(conflict());
        }
        let id = service_kit::approvals::random_uuid().map_err(Refusal::Other)?;
        let rows = tx
            .query(
                &format!(
                    "INSERT INTO bank.pay_yourself_moves (id, user_id, move_key, source, asset_id, amount, status, owner, venue_nonce, prepared_at, sent_at) \
                     VALUES ($1::text::uuid, $2, $3, 'manual', $4, $5::text::numeric, 'sent', $6, $7, {at}, {at}) RETURNING {}",
                    move_cols(),
                    at = at("$8")
                ),
                &[
                    &id,
                    &user_id,
                    &input.move_key,
                    &PAY_IN_ASSET,
                    &format_amount(input.amount),
                    &owner,
                    &input.nonce,
                    &now.0,
                ],
            )
            .map_err(|e| pg(&e))?;
        rows.first()
            .map(move_of)
            .unwrap_or_else(|| Err(Refusal::Other("the move was not kept".to_owned())))
    })
}

pub fn set_rule(
    d: &Deps<'_>,
    user_id: &str,
    weekday: &str,
    cap: Amount,
    basis: &str,
    owner: &str,
) -> Result<Rule, Refusal> {
    let basis = if basis.is_empty() { "legacy" } else { basis };
    if !d
        .w
        .pay_yourself
        .realised
        .as_ref()
        .is_some_and(|s| s.weekly_enabled())
    {
        return Err(unset());
    }
    if basis == "share" && cap > Amount::whole(100) {
        return Err(validation("The share cannot exceed 100%."));
    }
    if d.t.partner.pay_in.is_none() {
        return Err(unset());
    }
    if cap <= Amount::ZERO {
        return Err(validation(
            "A weekly rule needs a most it may move above zero.",
        ));
    }
    let iso = WEEKDAYS
        .iter()
        .position(|w| *w == weekday)
        .and_then(|i| i64::try_from(i + 1).ok())
        .ok_or_else(|| Refusal::Other(format!("{weekday} is no weekday")))?;
    if !owner.is_empty() {
        let current = with(d.store(), |c| rule(c, user_id))?.ok_or_else(unset)?;
        let owner = owner.to_lowercase();
        if current.weekday != iso
            || current.earnings != basis
            || current.cap != cap
            || !weekly::wallets(d, &current).is_some_and(|list| list.contains(&owner))
        {
            return Err(validation("Choose a wallet listed for this payday."));
        }
        return in_tx(d.store(), |tx| {
            tx.query(
                "SELECT id FROM bank.pay_yourself_rules WHERE user_id=$1 FOR UPDATE",
                &[&user_id],
            )
            .map_err(|e| pg(&e))?;
            if rule(tx,user_id)?.as_ref()!=Some(&current) || !tx.query("SELECT id FROM bank.pay_yourself_moves WHERE user_id=$1 AND source='rule' AND status='prepared' AND skipped_at IS NULL LIMIT 1",&[&user_id]).map_err(|e|pg(&e))?.is_empty() {
                return Err(validation("Check the current payday before changing wallets."));
            }
            let rows=tx.query(&format!("UPDATE bank.pay_yourself_rules SET earning_owner=$2,retry_at=NULL WHERE user_id=$1 RETURNING {}",rule_cols()),&[&user_id,&owner]).map_err(|e|pg(&e))?;
            rows.first().map(rule_of).unwrap_or_else(|| Err(unset()))
        });
    }
    let now = d.now();
    let id = service_kit::approvals::random_uuid().map_err(Refusal::Other)?;
    with(d.store(), |c| {
        let rows = c
            .query(
                &format!(
                    "INSERT INTO bank.pay_yourself_rules (id, user_id, weekday, asset_id, cap, created_at, next_run_at, earnings, counted_from) \
                     VALUES ($1::text::uuid, $2, $3::int8::smallint, $4, $5::text::numeric, {}, {}, $8, CASE WHEN $8='legacy' THEN NULL ELSE {start} END) \
                     ON CONFLICT (user_id) DO UPDATE SET weekday = EXCLUDED.weekday, cap = EXCLUDED.cap, next_run_at = CASE WHEN bank.pay_yourself_rules.earnings!='paused' AND bank.pay_yourself_rules.next_run_at <= {start} THEN bank.pay_yourself_rules.next_run_at ELSE EXCLUDED.next_run_at END, earnings=EXCLUDED.earnings, counted_from=COALESCE(bank.pay_yourself_rules.counted_from,bank.pay_yourself_rules.last_run_at,bank.pay_yourself_rules.created_at), \
                     manual_from=CASE WHEN bank.pay_yourself_rules.earnings='legacy' AND EXCLUDED.earnings!='legacy' THEN {start} ELSE bank.pay_yourself_rules.manual_from END \
                     WHERE bank.pay_yourself_rules.earnings='legacy' OR EXCLUDED.earnings!='legacy' \
                     RETURNING {}",
                    at("$6"),
                    at("$7"),
                    rule_cols(),start=at("$6")
                ),
                &[
                    &id,
                    &user_id,
                    &iso,
                    &PAY_IN_ASSET,
                    &format_amount(cap),
                    &now.0,
                    &next_weekday(iso, now).0,&basis,
                ],
            )
            .map_err(|e| pg(&e))?;
        rows.first().map(rule_of).unwrap_or_else(|| {
            Err(validation(
                "Choose a fixed amount or a share for your weekly rule.",
            ))
        })
    })
}

/// "Pay yourself for this week now". It names the payday they saw, so an older page never prepares another one.
fn this_week_now(d: &Deps<'_>, user_id: &str, input: &Value) -> Result<Rule, Refusal> {
    if d.t.partner.pay_in.is_none() {
        return Err(unset());
    }
    let cap = amount_of(text(input, "cap"))?;
    let current = with(d.store(), |c| rule(c, user_id))?.ok_or_else(unset)?;
    if current.earnings != text(input, "earnings")
        || current.cap != cap
        || usize::try_from(current.weekday - 1)
            .ok()
            .and_then(|i| WEEKDAYS.get(i))
            != Some(&text(input, "weekday"))
    {
        return Err(validation(
            "Your payday changed. Read it again before you press.",
        ));
    }
    weekly::prepare_early(d, &current)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct RunDue {
    pub prepared: i64,
    pub nothing: i64,
    pub unread: i64,
}

impl RunDue {
    pub fn json(&self) -> Json {
        Json::obj([
            ("prepared", Json::int(self.prepared)),
            ("nothing", Json::int(self.nothing)),
            ("unread", Json::int(self.unread)),
        ])
    }
}

pub fn run_weekly(d: &Deps<'_>) -> Result<(), Refusal> {
    weekly::reconcile(d)?;
    run_due(d, 25).map(|_| ())
}

pub fn run_due(d: &Deps<'_>, limit: i64) -> Result<RunDue, Refusal> {
    let now = d.now();
    // Claim a short turn before asking Trading. A slow or unreadable result
    // keeps its original window, behind everyone still waiting for a turn.
    let due = with(d.store(), |c| {
        c.query(
            &format!(
                "UPDATE bank.pay_yourself_rules SET retry_at={now} + interval '30 seconds'
                 WHERE id IN (SELECT id FROM bank.pay_yourself_rules r
                  WHERE earnings!='paused' AND next_run_at <= {now}
                  AND (retry_at IS NULL OR retry_at <= {now})
                  AND NOT EXISTS (SELECT 1 FROM bank.pay_yourself_moves m
                    WHERE m.user_id=r.user_id AND m.status='prepared' AND m.skipped_at IS NULL)
                  ORDER BY retry_at NULLS FIRST,next_run_at,id LIMIT $2 FOR UPDATE SKIP LOCKED)
                 RETURNING {}",
                rule_cols(),
                now = at("$1")
            ),
            &[&now.0, &limit],
        )
        .map_err(|e| pg(&e))
    })?;
    let mut out = RunDue::default();
    for row in due {
        if rule_of(&row)
            .and_then(|r| weekly::prepare(d, &r, &mut out))
            .is_err()
        {
            out.unread += 1;
        }
    }
    Ok(out)
}

fn text<'a>(input: &'a Value, key: &str) -> &'a str {
    input.get(key).as_str().unwrap_or_default()
}

pub fn answer(d: &Deps<'_>, ctx: &Ctx<'_>) -> Option<Result<Json, Refusal>> {
    let user = ctx
        .principal
        .map(|p| p.user_id.as_str())
        .unwrap_or_default();
    let input = &ctx.input;
    Some(match ctx.call.path {
        "payYourself.bill" => bills::save(d, ctx),
        "payYourself.summary" => summary(d, user),
        "payYourself.record" | "payYourself.setRule"
            if !ctx.principal.is_some_and(|p| {
                p.kid.is_none() && p.sub_account.is_none() && !p.sid.is_empty()
            }) =>
        {
            Err(unset())
        }
        "payYourself.record" => amount_of(text(input, "amount")).and_then(|amount| {
            record(
                d,
                user,
                &RecordInput {
                    move_key: text(input, "moveKey"),
                    owner: text(input, "owner"),
                    nonce: text(input, "nonce"),
                    amount,
                },
            )
            .map(|m| m.json())
        }),
        "payYourself.setRule" if !text(input, "skip").is_empty() => {
            weekly::skip(d, user, text(input, "skip")).map(|r| r.json())
        }
        "payYourself.setRule" if text(input, "now") == "week" => {
            this_week_now(d, user, input).map(|r| r.json())
        }
        "payYourself.setRule" => amount_of(text(input, "cap"))
            .and_then(|cap| {
                set_rule(
                    d,
                    user,
                    text(input, "weekday"),
                    cap,
                    text(input, "earnings"),
                    text(input, "owner"),
                )
            })
            .map(|r| r.json()),
        _ => return None,
    })
}

fn limit_of(body: &Value) -> Option<i64> {
    let fields = match body {
        Value::Object(f) => f.as_slice(),
        Value::Undefined | Value::Null => &[],
        _ => return None,
    };
    if fields.iter().any(|(k, _)| k != "limit") {
        return None;
    }
    let n = body.get("limit").as_number()?;
    let whole = n.fract() == 0.0;
    if !whole || !(1.0..=500.0).contains(&n) {
        return None;
    }
    service_kit::json::whole(n)
}

pub fn job(d: &Deps<'_>, path: &str, body: &Value) -> Option<Response> {
    if path != RUN_DUE {
        return None;
    }
    let Some(limit) = limit_of(body) else {
        return Some(Response {
            status: 400,
            body: Json::obj([
                ("error", Json::str("body not in shape")),
                ("code", Json::str("bank.validation_failed")),
            ])
            .compact(),
        });
    };
    Some(match run_due(d, limit) {
        Ok(report) => ok(&report.json()),
        Err(r) => job_failed(r),
    })
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;

    fn at(iso: &str) -> Instant {
        service_kit::time::zod_datetime(iso, true).unwrap()
    }

    fn day(weekday: &str) -> i64 {
        i64::try_from(WEEKDAYS.iter().position(|w| *w == weekday).unwrap() + 1).unwrap()
    }

    #[test]
    fn is_the_start_of_the_next_such_day_strictly_after_now() {
        let next = |w: &str, now: &str| next_weekday(day(w), at(now)).iso();
        assert_eq!(
            next("friday", "2026-11-17T10:00:00Z"),
            "2026-11-20T00:00:00.000Z"
        );
        assert_eq!(
            next("tuesday", "2026-11-17T10:00:00Z"),
            "2026-11-24T00:00:00.000Z"
        );
        assert_eq!(
            next("friday", "2026-11-20T00:00:00Z"),
            "2026-11-27T00:00:00.000Z"
        );
        assert_eq!(
            next("sunday", "2026-11-22T23:59:59Z"),
            "2026-11-29T00:00:00.000Z"
        );
        assert_eq!(
            next("monday", "2026-11-22T23:59:59Z"),
            "2026-11-23T00:00:00.000Z"
        );
    }
}
