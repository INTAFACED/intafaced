//! A weekly instruction is a proposal for the owner to review. It cannot move money.
//! The high and its unique instruction are committed together. Only a higher net result
//! can support another proposal. An unanswered one blocks new proposals.
use super::{Deps, Read, Refusal, Rule, RunDue, amount_of, at, in_tx, next_weekday, pg, rule};
use postgres::GenericClient;
use service_kit::money::{Amount, Rounding, format_amount, mul_div};

fn gross(net: Amount, high: Amount, cap: Amount, share: bool) -> Amount {
    if net <= high {
        return Amount::ZERO;
    }
    let fresh = net - high;
    let ask = if share {
        mul_div(fresh, cap, Amount::whole(100), Rounding::Floor)
    } else {
        cap
    };
    // Only the practice venue is allowed here. One dollar comes out of the gross withdrawal.
    let gross = ask.saturating_add(Amount::ONE).min(fresh);
    // Whole cents, always down: what somebody reads is what moves, and the rest of a cent stays in their trading.
    let step = Amount::from_scaled(10_000_000_000_000_000);
    let rounded = Amount::from_scaled(gross.scaled() - gross.scaled() % step.scaled());
    if rounded > Amount::ONE {
        rounded
    } else {
        Amount::ZERO
    }
}

/// All wallets count toward the same high. Only the wallet named on the proposal can sign it.
/// On the first reading use the same best earner as the manual proposal. Never switch it silently.
fn source_wallet<'a>(
    accounts: &'a [(String, Amount)],
    total: Amount,
    previous: Option<&str>,
) -> Option<&'a String> {
    let mut seen = std::collections::BTreeSet::new();
    let mut sum = Amount::ZERO;
    let mut best: Option<&(String, Amount)> = None;
    for row in accounts {
        if !super::realised::lower_address(&row.0) || !seen.insert(row.0.as_str()) {
            return None;
        }
        sum = sum.checked_add(row.1)?;
        if previous.is_none_or(|owner| owner == row.0) && best.is_none_or(|b| row.1 > b.1) {
            best = Some(row);
        }
    }
    if sum != total {
        return None;
    }
    best.map(|row| &row.0)
}

// The first check on an older cap starts after the last period already accounted for.
// From then on every check reads back to the same date, even across a losing week.
fn start_of(r: &Rule) -> super::Instant {
    r.counted_from.or(r.last_run_at).unwrap_or(r.created_at)
}

/// Only offer wallets in the same complete, person-scoped snapshot used by the weekly check.
pub(super) fn wallets(d: &Deps<'_>, r: &Rule) -> Option<Vec<String>> {
    let source =
        d.w.pay_yourself
            .realised
            .as_ref()
            .filter(|s| s.weekly_enabled())?;
    let start = start_of(r);
    let end = super::Instant(d.now().0.min(r.next_run_at.0));
    if end.0 <= start.0 || r.earnings == "paused" {
        return None;
    }
    let Ok(Read::Realised(read)) = source.net(&r.user_id, &r.asset_id, start, end) else {
        return None;
    };
    if read.venue_id != "intafaced-practice"
        || read.as_of.0 < end.0
        || (!read.accounts.is_empty() || read.realised != Amount::ZERO)
            && source_wallet(&read.accounts, read.realised, None).is_none()
    {
        return None;
    }
    Some(
        read.accounts
            .into_iter()
            .map(|(wallet, _)| wallet)
            .collect(),
    )
}

/// What trading made in one period, read whole. Nothing in here decides on an amount.
struct Period {
    net: Amount,
    owner: Option<String>,
    start: super::Instant,
    end: super::Instant,
}

/// `None`: it can't be read whole right now, so nothing is offered from it.
fn read(
    d: &Deps<'_>,
    r: &Rule,
    start: super::Instant,
    end: super::Instant,
) -> Result<Option<Period>, Refusal> {
    let Some(source) =
        d.w.pay_yourself
            .realised
            .as_ref()
            .filter(|s| s.weekly_enabled())
    else {
        return Ok(None);
    };
    let Read::Realised(read) = source.net(&r.user_id, &r.asset_id, start, end)? else {
        return Ok(None);
    };
    let net = read.realised;
    let owner = source_wallet(&read.accounts, net, r.earning_owner.as_deref()).cloned();
    // An empty, complete reading can advance a week without choosing a wallet.
    // Never forget an owner or accept a positive total without its breakdown.
    if owner.is_none()
        && !(read.accounts.is_empty() && net == Amount::ZERO && r.earning_owner.is_none())
    {
        return Ok(None);
    }
    if read.venue_id != "intafaced-practice" || read.as_of.0 < end.0 {
        return Ok(None);
    }
    Ok(Some(Period {
        net,
        owner,
        start,
        end,
    }))
}

/// What this period pays, and the high it leaves behind. `None` while an earlier payday waits for its answer.
/// The amount somebody is shown and the amount that is prepared both come from here.
fn worth(
    c: &mut impl GenericClient,
    r: &Rule,
    period: &Period,
) -> Result<Option<(Amount, Amount)>, Refusal> {
    let payments=c.query(&format!("SELECT amount::text, status, source FROM bank.pay_yourself_moves WHERE user_id=$1 AND ((status='prepared' AND skipped_at IS NULL) OR (source='manual' AND sent_at >= GREATEST({}, (SELECT manual_from FROM bank.pay_yourself_rules WHERE user_id=$1)) AND sent_at < {}))",at("$2"),at("$3")),&[&r.user_id,&r.last_run_at.unwrap_or(period.start).0.max(period.start.0),&period.end.0]).map_err(|e|pg(&e))?;
    let mut manual = Amount::ZERO;
    for payment in payments {
        let status: String = payment.try_get(1).map_err(|e| pg(&e))?;
        if status == "prepared" {
            return Ok(None);
        }
        manual = manual.saturating_add(amount_of(
            payment.try_get::<_, &str>(0).map_err(|e| pg(&e))?,
        )?);
    }
    let high = r.rewarded_high.saturating_add(manual);
    // Older caps include the venue fee. Never enlarge the amount a person chose.
    let cap = if r.earnings == "legacy" {
        r.cap.max(Amount::ONE) - Amount::ONE
    } else {
        r.cap
    };
    let amount = gross(period.net, high, cap, r.earnings == "share");
    Ok(Some(if amount > Amount::ZERO {
        (amount, period.net)
    } else {
        (Amount::ZERO, high)
    }))
}

/// The proposal and the high it was worked out from, in one transaction. `next`: the day after this one.
fn keep(
    tx: &mut postgres::Transaction<'_>,
    r: &Rule,
    period: &Period,
    (amount, high): (Amount, Amount),
    next: super::Instant,
    now: super::Instant,
) -> Result<(), Refusal> {
    let Period {
        owner, start, end, ..
    } = period;
    if amount > Amount::ZERO {
        let id = service_kit::approvals::random_uuid().map_err(Refusal::Other)?;
        let key = format!("pay-yourself:rule:{}:{}", r.id, end.0);
        tx.execute(&format!("INSERT INTO bank.pay_yourself_moves (id,user_id,move_key,source,rule_id,asset_id,amount,status,owner,window_from,window_to,prepared_at) VALUES ($1::text::uuid,$2,$3,'rule',$4::text::uuid,$5,$6::text::numeric,'prepared',$7,{},{},{})",at("$8"),at("$9"),at("$10")),&[&id,&r.user_id,&key,&r.id,&r.asset_id,&format_amount(amount),owner,&start.0,&end.0,&now.0]).map_err(|e|pg(&e))?;
    }
    tx.execute(&format!("UPDATE bank.pay_yourself_rules SET retry_at=NULL,counted_from={},rewarded_high=$2::text::numeric, earning_owner=$3,last_run_at={},next_run_at={} WHERE id=$1::text::uuid",at("$6"),at("$4"),at("$5")),&[&r.id,&format_amount(high),owner,&end.0,&next.0,&start.0]).map_err(|e|pg(&e))?;
    Ok(())
}

fn lock(tx: &mut postgres::Transaction<'_>, r: &Rule) -> Result<Option<Rule>, Refusal> {
    tx.query(
        "SELECT id FROM bank.pay_yourself_rules WHERE id=$1::text::uuid FOR UPDATE",
        &[&r.id],
    )
    .map_err(|e| pg(&e))?;
    rule(tx, &r.user_id)
}

pub(super) fn prepare(d: &Deps<'_>, r: &Rule, out: &mut RunDue) -> Result<(), Refusal> {
    let Some(period) = read(d, r, start_of(r), r.next_run_at)? else {
        out.unread += 1;
        return Ok(());
    };
    let now = d.now();
    let prepared = in_tx(d.store(), |tx| {
        if lock(tx, r)?.as_ref() != Some(r) {
            return Ok(false);
        }
        let Some(worth) = worth(tx, r, &period)? else {
            return Ok(false);
        };
        let next = next_weekday(r.weekday, period.end);
        keep(tx, r, &period, worth, next, now)?;
        Ok(worth.0 > Amount::ZERO)
    })?;
    if prepared {
        out.prepared += 1;
    } else {
        out.nothing += 1;
    }
    Ok(())
}

const WEEK_MS: i64 = 604_800_000;

/// This week already had its payday: one that waits, or one of the last seven days, sent or skipped.
fn had_this_week(
    c: &mut impl GenericClient,
    r: &Rule,
    now: super::Instant,
) -> Result<bool, Refusal> {
    Ok(!c.query(&format!("SELECT 1 FROM bank.pay_yourself_moves WHERE user_id=$1 AND source='rule' AND ((status='prepared' AND skipped_at IS NULL) OR prepared_at > {}) LIMIT 1",at("$2")),&[&r.user_id,&(now.0-WEEK_MS)]).map_err(|e|pg(&e))?.is_empty())
}

/// The week somebody is in, before its regular day. Whoever has just chosen their day may still be paid for
/// the seven days before. Later weeks go on from the same date, so no win is counted twice.
fn this_week(d: &Deps<'_>, r: &Rule, now: super::Instant) -> Result<Option<Period>, Refusal> {
    if !matches!(r.earnings.as_str(), "share" | "fixed") || r.next_run_at.0 <= now.0 {
        return Ok(None);
    }
    let start = start_of(r).0;
    let start = if r.last_run_at.is_none() {
        start.min(now.0 - WEEK_MS)
    } else {
        start
    };
    read(d, r, super::Instant(start), now)
}

/// What they could be paid for this week now, zero where it made nothing yet. `None`: nothing to offer or to say.
pub(super) fn early(d: &Deps<'_>, r: &Rule) -> Result<Option<Amount>, Refusal> {
    let now = d.now();
    if super::with(d.store(), |c| had_this_week(c, r, now))? {
        return Ok(None);
    }
    let Some(period) = this_week(d, r, now)? else {
        return Ok(None);
    };
    Ok(super::with(d.store(), |c| worth(c, r, &period))?.map(|(amount, _)| amount))
}

/// Prepares this week's payday before its day, when they ask for it. It moves no money, and the regular day stays.
/// Asked twice, or on two devices, it answers with the one that is there.
pub(super) fn prepare_early(d: &Deps<'_>, r: &Rule) -> Result<Rule, Refusal> {
    let now = d.now();
    if super::with(d.store(), |c| had_this_week(c, r, now))? {
        return Ok(r.clone());
    }
    let changed = || super::validation("Your payday changed. Read it again before you press.");
    let period = this_week(d, r, now)?.ok_or_else(|| {
        super::validation("This week’s trading results can’t be read right now. Try again.")
    })?;
    in_tx(d.store(), |tx| {
        let current = lock(tx, r)?.ok_or_else(changed)?;
        if had_this_week(tx, &current, now)? {
            return Ok(current);
        }
        if current != *r {
            return Err(changed());
        }
        let worth = worth(tx, r, &period)?.ok_or_else(changed)?;
        if worth.0 == Amount::ZERO {
            return Err(super::validation(
                "There are no new wins to pay out this week yet.",
            ));
        }
        keep(tx, r, &period, worth, r.next_run_at, now)?;
        rule(tx, &r.user_id)?.ok_or_else(changed)
    })
}

/// Receipts arrive from the exchange by user and business key. The person and the timer
/// use the same route, amount, network and precision checks before touching the stored move.
pub(super) fn completed(
    d: &Deps<'_>,
    user: &str,
    key: &str,
) -> Option<super::realised::Withdrawal> {
    let rail = d.t.partner.pay_in.as_ref()?;
    let receipt = d.w.pay_yourself.realised.as_ref()?.completed(user, key)?;
    if !super::realised::lower_address(&receipt.owner)
        || !super::nonce_shape(&receipt.nonce)
        // Their own wallet or their own Spending: either way it is this week's payday, also when the switch moved in between.
        || (receipt.destination != receipt.owner && receipt.destination != rail.route(user))
        || receipt.tx_hash.len() != 66
        || !receipt
            .tx_hash
            .strip_prefix("0x")
            .is_some_and(|hex| hex.bytes().all(|c| c.is_ascii_hexdigit()))
        || receipt.amount <= Amount::ONE
        || receipt.amount.scaled() % 1_000_000_000_000 != 0
    {
        return None;
    }
    Some(receipt)
}

/// A browser may be gone by the time a payout lands. This path cannot send anything.
/// Skipping clears only this proposal. A receipt arriving afterwards still wins.
pub(super) fn skip(d: &Deps<'_>, user: &str, key: &str) -> Result<Rule, Refusal> {
    let unread = || super::validation("Check the payment in Trading before skipping this week.");
    let owned=super::with(d.store(),|c|c.query_opt("SELECT skipped_at IS NOT NULL FROM bank.pay_yourself_moves WHERE user_id=$1 AND move_key=$2 AND source='rule' AND status='prepared'", &[&user,&key]).map_err(|e|pg(&e)))?.ok_or_else(unread)?;
    if !owned.get::<_, bool>(0)
        && !d
            .w
            .pay_yourself
            .realised
            .as_ref()
            .is_some_and(|s| s.weekly_enabled() && s.can_skip(user, key))
    {
        return Err(unread());
    }
    in_tx(d.store(), |tx| {
        if tx.execute("UPDATE bank.pay_yourself_moves SET skipped_at=coalesce(skipped_at,now()) WHERE user_id=$1 AND move_key=$2 AND source='rule' AND status='prepared'", &[&user,&key]).map_err(|e|pg(&e))?!=1{return Err(unread());}
        rule(tx, user)?.ok_or_else(unread)
    })
}
/// Each key has at most one withdrawal, including when trading allowed only a smaller amount.
/// Check the venue outside the transaction and finish only the still-pending proposal.
pub(super) fn reconcile(d: &Deps<'_>) -> Result<(), Refusal> {
    if d.t.partner.pay_in.is_none()
        || !d
            .w
            .pay_yourself
            .realised
            .as_ref()
            .is_some_and(|s| s.weekly_enabled())
    {
        return Ok(());
    }
    let batch = d.now().0.div_euclid(30_000).to_string();
    let rows = super::with(d.store(), |c| {
        c.query(
            "SELECT m.user_id,m.move_key,m.owner,m.amount::text FROM bank.pay_yourself_moves m
 JOIN bank.pay_yourself_rules r ON r.id=m.rule_id AND r.user_id=m.user_id
 WHERE m.source='rule' AND m.status='prepared' AND m.asset_id='USDC'
 AND ((m.window_from=r.counted_from AND m.owner=r.earning_owner AND m.skipped_at IS NULL) OR m.skipped_at>now()-interval '30 days')
 ORDER BY hashtext(m.move_key || $1::text) LIMIT 12",
            &[&batch],
        )
        .map_err(|e| pg(&e))
    })?;
    for row in rows {
        let text = |i: usize| row.try_get::<_, &str>(i).map_err(|e| pg(&e));
        let user = text(0)?;
        let key = text(1)?;
        let Some(receipt) = completed(d, user, key) else {
            continue;
        };
        if receipt.owner != text(2)? || receipt.amount > amount_of(text(3)?)? {
            continue;
        }
        super::with(d.store(), |c| {
            c.execute(&format!(
   "UPDATE bank.pay_yourself_moves SET status='sent',skipped_at=NULL,amount=$4::text::numeric,venue_nonce=$5,sent_at={}
    WHERE user_id=$1 AND move_key=$2 AND owner=$3 AND status='prepared' AND amount>=$4::text::numeric",at("$6")),
   &[&user,&key,&receipt.owner,&format_amount(receipt.amount),&receipt.nonce,&d.now().0]).map_err(|e|pg(&e))
        })?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn one_high_includes_losing_wallets_and_preserves_the_wallet_to_sign() {
        let a = format!("0x{}", "a".repeat(40));
        let b = format!("0x{}", "b".repeat(40));
        let rows = [
            (a.clone(), Amount::whole(-900)),
            (b.clone(), Amount::whole(200)),
        ];
        let net = Amount::whole(-700);
        assert_eq!(source_wallet(&rows, net, None), Some(&b));
        assert_eq!(source_wallet(&rows, net, Some(&a)), Some(&a));
        assert_eq!(
            gross(net, Amount::ZERO, Amount::whole(25), true),
            Amount::ZERO
        );
        assert_eq!(source_wallet(&rows, Amount::whole(200), None), None);
        assert_eq!(
            source_wallet(&rows[1..], Amount::whole(200), Some(&a)),
            None
        );
        assert_eq!(
            source_wallet(
                &[rows[1].clone(), rows[1].clone()],
                Amount::whole(400),
                None
            ),
            None
        );
        assert_eq!(source_wallet(&[], Amount::ZERO, None), None);
    }

    // Catches: "$4.33" in the offer and $4.333594 in the wallet.
    #[test]
    fn a_payday_is_whole_cents_and_never_more_than_was_won() {
        let won = Amount::from_scaled(5_333_594_000_000_000_000);
        for (share, cap, cents) in [(false, 50, 533), (true, 100, 533), (true, 50, 366)] {
            assert_eq!(
                gross(won, Amount::ZERO, Amount::whole(cap), share),
                Amount::from_scaled(cents * 10_000_000_000_000_000)
            );
        }
        // Less than a cent would be left after the dollar it costs.
        let little = Amount::from_scaled(1_009_999_000_000_000_000);
        assert_eq!(
            gross(little, Amount::ZERO, Amount::whole(50), false),
            Amount::ZERO
        );
    }

    #[test]
    fn recovery_does_not_reward_the_same_high_again() {
        let first = Amount::whole(200);
        let share = Amount::whole(25);
        for (net, expected) in [(50, 0), (200, 0), (240, 11)] {
            assert_eq!(
                gross(Amount::whole(net), first, share, true),
                Amount::whole(expected)
            );
        }
        assert_eq!(
            gross(Amount::whole(240), first, Amount::whole(80), false),
            Amount::whole(40)
        );
        assert_eq!(
            gross(Amount::whole(201), first, Amount::whole(80), false),
            Amount::ZERO
        );
    }
}
