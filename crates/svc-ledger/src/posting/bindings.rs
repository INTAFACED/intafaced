use service_kit::json::Json;

use crate::errors::Failure;
use crate::posting::PostError;
use crate::posting::engine::Posted;
use crate::posting::rules::{Direction, PostRequest};

pub const CAMPAIGN_LOCK_UNBOUND: &str = "ledger.campaign_lock_unbound";

pub trait Reader {
    fn tx_by_key(&self, key: &str) -> Result<Option<Posted>, PostError>;
}

fn refuse<T>(code: &str, lead: &str, why: &str) -> Result<T, PostError> {
    Err(PostError::Refused(Failure::ledger(
        code,
        format!("{lead}: {why}"),
    )))
}

fn text(v: Option<&Json>) -> &str {
    match v {
        Some(Json::String(s)) => s,
        _ => "",
    }
}

fn strict_eq(a: Option<&Json>, b: Option<&Json>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(Json::Null), Some(Json::Null)) => true,
        (Some(Json::Bool(x)), Some(Json::Bool(y))) => x == y,
        (Some(Json::Number(x)), Some(Json::Number(y))) => x == y,
        (Some(Json::String(x)), Some(Json::String(y))) => x == y,
        _ => false,
    }
}

fn is_reward_key(k: &str) -> bool {
    let mut parts = k.split(':');
    let head = parts.next().unwrap_or("");
    let mut hb = head.bytes();
    let rest: Vec<&str> = parts.collect();
    hb.next().is_some_and(|c| c.is_ascii_lowercase())
        && hb.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
        && !rest.is_empty()
        && rest.iter().all(|p| {
            !p.is_empty()
                && p.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
        })
}

fn lock_pot(reward_key: &str, asset: &str) -> Option<String> {
    let key_ok = reward_key.encode_utf16().count() <= 200 - "campaigns:forfeit:".len()
        && is_reward_key(reward_key);
    let asset_ok = !asset.is_empty()
        && asset.encode_utf16().count() <= 16
        && service_kit::money::js_trim(asset) == asset;
    (key_ok && asset_ok).then(|| format!("campaigns:lock:{}", reward_key.replace(':', ".")))
}

pub fn campaign_lock(l: &dyn Reader, r: &PostRequest) -> Result<(), PostError> {
    const LEAD: &str = "A locked campaign reward must match its posted lock";
    let no = |why: &str| refuse(CAMPAIGN_LOCK_UNBOUND, LEAD, why);
    let locked = r.reason == "campaigns.reward.locked";
    if !locked && r.reason != "campaigns.reward.forfeited" {
        return Ok(());
    }
    if r.module != "campaigns" {
        return no("not the campaigns module");
    }
    let reward_key = text(r.meta("rewardKey"));
    let user = text(r.meta("userId"));
    if reward_key.is_empty() || user.is_empty() {
        return no("no reward key or customer");
    }
    if r.entries.len() != 2 {
        return no("not the locked reward shape");
    }
    let pot_at = r
        .entries
        .iter()
        .position(|e| e.account.owner_type == "module");
    let (Some(pot), Some(other)) = (
        pot_at.and_then(|i| r.entries.get(i)),
        pot_at.and_then(|i| {
            r.entries
                .iter()
                .enumerate()
                .find(|(j, _)| *j != i)
                .map(|(_, e)| e)
        }),
    ) else {
        return no("not the locked reward shape");
    };
    let asset = pot.account.asset_id.as_str();
    let Some(own_pot) = lock_pot(reward_key, asset) else {
        return no("the reward key is not a stored reward key");
    };
    if pot.account.owner_id != own_pot {
        return no("another reward's pot");
    }
    if other.account.asset_id != asset {
        return no("the legs are in two assets");
    }

    if locked {
        if r.idempotency_key != format!("campaigns:lock:{reward_key}") {
            return no("the key does not name its reward");
        }
        if l.tx_by_key(&format!("reward:{reward_key}"))?.is_some() {
            return no("this reward was already paid");
        }
        return Ok(());
    }

    if r.idempotency_key != format!("campaigns:forfeit:{reward_key}") {
        return no("the key does not name its reward");
    }
    let lock = l.tx_by_key(&format!("campaigns:lock:{reward_key}"))?;
    let Some(lock) =
        lock.filter(|t| t.module == "campaigns" && t.reason == "campaigns.reward.locked")
    else {
        return no("no posted lock");
    };
    if !strict_eq(lock.meta("userId"), Some(&Json::str(user))) {
        return no("another customer");
    }
    let Some(held) = lock
        .entries
        .iter()
        .find(|e| e.direction == Direction::Debit && e.asset_id == asset)
    else {
        return no("the lock is in another asset");
    };
    if pot.amount != held.amount {
        return no("not the whole locked amount");
    }
    Ok(())
}
