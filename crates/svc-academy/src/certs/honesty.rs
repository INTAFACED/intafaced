use service_kit::json::Json;

use crate::errors::Refusal;

pub const LEDGER_REFUSE_CODE: &str = "academy.cert_grant_ledger_refuse_closed";
pub const XP_IDENTITY_GRAPH_EVENT: &str = "xpEarned";
pub const LEDGER_RESIDUAL: &str = "TRK-academy.certs — cert grant posts no ledger; XP via svc-identity rank graph only; no fake perks";

pub const LEDGER_BANNED_KEYS: [&str; 15] = [
    "ledgerTxId",
    "ledgerEntryId",
    "ledgerBalance",
    "PostRequest",
    "EntryInput",
    "recipes",
    "recipe",
    "ifcAmount",
    "prizePool",
    "certFee",
    "rank_state",
    "rankState",
    "localRank",
    "academyRank",
    "awardXpLocal",
];

pub const FAKE_PERK_BANNED_KEYS: [&str; 5] = [
    "fakePerk",
    "cosmeticPerk",
    "claimedPerks",
    "inventedPerks",
    "unlockedPerks",
];

pub const PERK_MONEY_BANNED_KEYS: [&str; 11] = [
    "perkMoney",
    "perkAmount",
    "ifcPerk",
    "ifcGrant",
    "certPerkMap",
    "inventedFeeDiscountBps",
    "perkBalance",
    "perkPayout",
    "perkPayoutAmount",
    "inventedPerkPayout",
    "certToPerkMoneyMap",
];

const LEDGER_MESSAGE: &str = "Cert grant does not post ledger money — XP only via intafaced.identity.xp.earned (svc-identity rank graph); refuse-closed";
const FAKE_PERK_MESSAGE: &str = "Fake / cosmetic cert perks are refuse-closed — perks come only from svc-identity rank after XP; no invent";
const LOCAL_RANK_MESSAGE: &str = "Academy does not write rank_state — XP publishes xpEarned for svc-identity only; refuse-closed";
pub const INVENT_MESSAGE: &str = "Cert perk money / cert→perk map is refuse-closed — perks come only from svc-identity rank after XP (§4.1); no invent";
pub const PERK_REFUSE_CODE: &str = "academy.cert_perk_refuse_closed";

fn refuse(message: &str, code: &str) -> Refusal {
    Refusal::Internal {
        message: message.to_owned(),
        code: Some(code.to_owned()),
    }
}

fn holds(payload: &Json, key: &str) -> bool {
    payload.get(key).is_some_and(|v| *v != Json::Null)
}

fn keys(payload: &Json) -> Vec<&str> {
    match payload {
        Json::Object(fields) => fields.iter().map(|(k, _)| k.as_str()).collect(),
        _ => Vec::new(),
    }
}

pub fn decide_ledger_post() -> Json {
    Json::obj([
        ("ok", Json::Bool(false)),
        ("code", Json::str(LEDGER_REFUSE_CODE)),
        ("ledgerPosted", Json::Bool(false)),
        ("rankWriter", Json::str("svc-identity")),
        ("xpGraph", Json::str("intafaced.identity.xp.earned")),
        ("academyWritesRankState", Json::Bool(false)),
        ("residual", Json::str(LEDGER_RESIDUAL)),
    ])
}

pub fn is_ledger_refuse_closed(decision: &Json) -> bool {
    decision.get("ok") == Some(&Json::Bool(false))
        && decision.get("code") == Some(&Json::str(LEDGER_REFUSE_CODE))
        && decision.get("ledgerPosted") == Some(&Json::Bool(false))
        && decision.get("academyWritesRankState") == Some(&Json::Bool(false))
}

pub fn is_identity_rank_xp_event(event: &str) -> bool {
    event == XP_IDENTITY_GRAPH_EVENT
}

pub fn is_academy_local_rank_write(event: &str) -> bool {
    matches!(event, "rankUpdated" | "rank_state" | "awardXpLocal")
}

pub fn assert_may_publish_on_identity_graph(event: &str) -> Result<(), Refusal> {
    if is_academy_local_rank_write(event) || !is_identity_rank_xp_event(event) {
        return Err(refuse(LOCAL_RANK_MESSAGE, LEDGER_REFUSE_CODE));
    }
    Ok(())
}

pub fn assert_never_posts_ledger(payload: &Json) -> Result<(), Refusal> {
    if LEDGER_BANNED_KEYS.iter().any(|k| holds(payload, k)) {
        return Err(refuse(LEDGER_MESSAGE, LEDGER_REFUSE_CODE));
    }
    Ok(())
}

pub fn assert_no_fake_perks(payload: &Json) -> Result<(), Refusal> {
    if FAKE_PERK_BANNED_KEYS.iter().any(|k| holds(payload, k)) {
        return Err(refuse(FAKE_PERK_MESSAGE, LEDGER_REFUSE_CODE));
    }
    Ok(())
}

pub fn assert_grant_path_honest(payload: &Json) -> Result<(), Refusal> {
    assert_never_posts_ledger(payload)?;
    assert_no_fake_perks(payload)?;
    let k = keys(payload);
    if k.contains(&"rankUpdated") || k.contains(&"rank_state") {
        return Err(refuse(LOCAL_RANK_MESSAGE, LEDGER_REFUSE_CODE));
    }
    Ok(())
}

pub fn assert_no_perk_money(payload: &Json) -> Result<(), Refusal> {
    assert_grant_path_honest(payload)?;
    if PERK_MONEY_BANNED_KEYS.iter().any(|k| holds(payload, k)) {
        return Err(refuse(INVENT_MESSAGE, PERK_REFUSE_CODE));
    }
    Ok(())
}

pub fn ledger_status_line() -> String {
    format!(
        "grantLedger=0 xpGraph={XP_IDENTITY_GRAPH_EVENT} rankWriter=svc-identity fakePerk=0 code={LEDGER_REFUSE_CODE}"
    )
}
