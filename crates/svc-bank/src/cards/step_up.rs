use service_kit::edge::Principal;

use super::Deps;
use crate::errors::Refusal;
use crate::transfers::step_up::{self, Binding};

fn f(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
    pairs
        .iter()
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect()
}

pub fn enforced(d: &Deps<'_>) -> bool {
    step_up::enforced(d.t)
}

pub fn require(
    d: &Deps<'_>,
    principal: &Principal,
    binding: &Binding,
    approval_id: Option<&str>,
    replay: bool,
) -> Result<(), Refusal> {
    step_up::require_with(d.t, principal, binding, approval_id, replay)
}

pub fn unfreeze(actor: &str, card_id: &str, from_status: &str) -> Binding {
    Binding {
        action_type: "bank.step_up.cards.unfreeze",
        operation_key: format!("{card_id}:{from_status}"),
        fields: f(&[
            ("actor", actor),
            ("cardId", card_id),
            ("fromStatus", from_status),
            ("status", "active"),
        ]),
    }
}

pub fn issue(actor: &str, card_id: &str, asset_id: &str, per_authorization_limit: &str) -> Binding {
    Binding {
        action_type: "bank.step_up.cards.issue",
        operation_key: card_id.to_owned(),
        fields: f(&[
            ("actor", actor),
            ("cardId", card_id),
            ("assetId", asset_id),
            ("settlementAssetId", ""),
            ("cashbackBps", ""),
            ("perAuthorizationLimit", per_authorization_limit),
            ("cardType", "virtual"),
            ("shippingAddress", ""),
        ]),
    }
}
