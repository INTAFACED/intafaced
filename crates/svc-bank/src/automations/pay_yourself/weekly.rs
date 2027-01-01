//! A weekly instruction is a proposal for the owner to review. It cannot move money.
//! The high and its unique instruction are committed together. Only a higher net result
//! can support another proposal. An unanswered one blocks new proposals.
use super::{Deps, Read, Refusal, Rule, RunDue, amount_of, at, in_tx, next_weekday, pg, rule};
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
    let step = Amount::from_scaled(1_000_000_000_000);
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

pub(super) fn prepare(d: &Deps<'_>, r: &Rule, out: &mut RunDue) -> Result<(), Refusal> {
    let Some(source) =
        d.w.pay_yourself
            .realised
            .as_ref()
            .filter(|s| s.weekly_enabled())
    else {
        out.unread += 1;
        return Ok(());
    };
    let start = start_of(r);
    let end = r.next_run_at;
    let Read::Realised(read) = source.net(&r.user_id, &r.asset_id, start, end)? else {
        out.unread += 1;
        return Ok(());
    };
    let net = read.realised;
    let owner = source_wallet(&read.accounts, net, r.earning_owner.as_deref());
    // An empty, complete reading can advance a week without choosing a wallet.
    // Never forget an owner or accept a positive total without its breakdown.
    if owner.is_none()
        && !(read.accounts.is_empty() && net == Amount::ZERO && r.earning_owner.is_none())
    {
        out.unread += 1;
        return Ok(());
    }
    if read.venue_id != "intafaced-practice" || read.as_of.0 < end.0 {
        out.unread += 1;
        return Ok(());
    }
    let now = d.now();
    let prepared = in_tx(d.store(), |tx| {
        tx.query(
            "SELECT id FROM bank.pay_yourself_rules WHERE id=$1::text::uuid FOR UPDATE",
            &[&r.id],
        )
        .map_err(|e| pg(&e))?;
        if rule(tx, &r.user_id)?.as_ref() != Some(r) {
            return Ok(false);
        }
        let payments=tx.query(&format!("SELECT amount::text, status, source FROM bank.pay_yourself_moves WHERE user_id=$1 AND ((status='prepared' AND skipped_at IS NULL) OR (source='manual' AND sent_at >= GREATEST({}, (SELECT manual_from FROM bank.pay_yourself_rules WHERE user_id=$1)) AND sent_at < {}))",at("$2"),at("$3")),&[&r.user_id,&r.last_run_at.unwrap_or(start).0.max(start.0),&end.0]).map_err(|e|pg(&e))?;
        let mut manual = Amount::ZERO;
        for payment in payments {
            let status: String = payment.try_get(1).map_err(|e| pg(&e))?;
            if status == "prepared" {
                return Ok(false);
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
        let amount = gross(net, high, cap, r.earnings == "share");
        let offer = amount > Amount::ZERO;
        if offer {
            let id = service_kit::approvals::random_uuid().map_err(Refusal::Other)?;
            let key = format!("pay-yourself:rule:{}:{}", r.id, end.0);
            tx.execute(&format!("INSERT INTO bank.pay_yourself_moves (id,user_id,move_key,source,rule_id,asset_id,amount,status,owner,window_from,window_to,prepared_at) VALUES ($1::text::uuid,$2,$3,'rule',$4::text::uuid,$5,$6::text::numeric,'prepared',$7,{},{},{})",at("$8"),at("$9"),at("$10")),&[&id,&r.user_id,&key,&r.id,&r.asset_id,&format_amount(amount),&owner,&start.0,&end.0,&now.0]).map_err(|e|pg(&e))?;
        }
        let high = if offer { net } else { high };
        tx.execute(&format!("UPDATE bank.pay_yourself_rules SET retry_at=NULL,counted_from=COALESCE(counted_from,{}),rewarded_high=$2::text::numeric, earning_owner=$3,last_run_at={},next_run_at={} WHERE id=$1::text::uuid",at("$6"),at("$4"),at("$5")),&[&r.id,&format_amount(high),&owner,&end.0,&next_weekday(r.weekday,end).0,&start.0]).map_err(|e|pg(&e))?;
        Ok(offer)
    })?;
    if prepared {
        out.prepared += 1;
    } else {
        out.nothing += 1;
    }
    Ok(())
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
