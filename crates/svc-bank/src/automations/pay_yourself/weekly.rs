//! A weekly instruction is a proposal for the owner to review. It cannot move money.
//! The high and its unique instruction are committed together. Only a higher net result
//! can support another proposal. An unanswered one blocks new proposals.
use super::{
    Deps, Read, Refusal, Rule, RunDue, amount_of, at, in_tx, next_weekday, pg, rule, validation,
};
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
    let Some(start) = r.counted_from else {
        return Err(validation("Set the weekly rule again."));
    };
    let end = r.next_run_at;
    let Read::Realised(read) = source.net(&r.user_id, &r.asset_id, start, end)? else {
        out.unread += 1;
        return Ok(());
    };
    let [(owner, net)] = read.accounts.as_slice() else {
        out.unread += 1;
        return Ok(());
    };
    if read.venue_id != "intafaced-practice"
        || read.as_of.0 < end.0
        || *net != read.realised
        || r.earning_owner.as_ref().is_some_and(|a| a != owner)
    {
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
        let payments=tx.query(&format!("SELECT amount::text, status, source FROM bank.pay_yourself_moves WHERE user_id=$1 AND (status='prepared' OR (source='manual' AND sent_at >= {} AND sent_at < {}))",at("$2"),at("$3")),&[&r.user_id,&r.last_run_at.unwrap_or(start).0.max(start.0),&end.0]).map_err(|e|pg(&e))?;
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
        let amount = gross(*net, high, r.cap, r.earnings == "share");
        let offer = amount > Amount::ZERO;
        if offer {
            let id = service_kit::approvals::random_uuid().map_err(Refusal::Other)?;
            let key = format!("pay-yourself:rule:{}:{}", r.id, end.0);
            tx.execute(&format!("INSERT INTO bank.pay_yourself_moves (id,user_id,move_key,source,rule_id,asset_id,amount,status,owner,window_from,window_to,prepared_at) VALUES ($1::text::uuid,$2,$3,'rule',$4::text::uuid,$5,$6::text::numeric,'prepared',$7,{},{},{})",at("$8"),at("$9"),at("$10")),&[&id,&r.user_id,&key,&r.id,&r.asset_id,&format_amount(amount),owner,&start.0,&end.0,&now.0]).map_err(|e|pg(&e))?;
        }
        let high = if offer { *net } else { high };
        tx.execute(&format!("UPDATE bank.pay_yourself_rules SET rewarded_high=$2::text::numeric, earning_owner=$3,last_run_at={},next_run_at={} WHERE id=$1::text::uuid",at("$4"),at("$5")),&[&r.id,&format_amount(high),owner,&end.0,&next_weekday(r.weekday,now).0]).map_err(|e|pg(&e))?;
        Ok(offer)
    })?;
    if prepared {
        out.prepared += 1;
    } else {
        out.nothing += 1;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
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
