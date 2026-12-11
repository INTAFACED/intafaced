use std::collections::HashSet;

use service_kit::json::Json;

use crate::book::types::{EngineOrder, Reject, SubmitResult};
use crate::journal::record::{JournalRecord, js_string};

pub const CLIENT_ORDER_ID_REUSE: &str = "client_order_id_reuse";
pub const CLIENT_ORDER_ID_REUSE_MESSAGE: &str =
    "clientOrderId already used in this account/environment domain";

pub type ClientIdKey = (String, String, String);

fn trimmed(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}

pub fn key_of(order: &EngineOrder) -> Option<ClientIdKey> {
    let client = trimmed(order.client_order_id.as_deref())?;
    let environment = order
        .environment
        .as_deref()
        .map(str::trim)
        .unwrap_or_default()
        .to_owned();
    Some((order.account_id.clone(), environment, client))
}

fn key_of_json(order: &Json) -> Option<ClientIdKey> {
    let text = |field: &str| match order.get(field) {
        Some(Json::String(s)) => Some(s.as_str()),
        _ => None,
    };
    let client = trimmed(text("clientOrderId"))?;
    let environment = text("environment")
        .map(str::trim)
        .unwrap_or_default()
        .to_owned();
    Some((js_string(order.get("accountId")), environment, client))
}

pub fn claims_in(records: &[JournalRecord]) -> impl Iterator<Item = ClientIdKey> + '_ {
    records
        .iter()
        .filter(|r| r.kind() == Some("submit"))
        .filter_map(|r| r.field("order").and_then(key_of_json))
}

pub fn releases(result: &SubmitResult) -> bool {
    !result.accepted
        && result.fills.is_empty()
        && result.resting.is_none()
        && result.triggered.iter().all(|t| t.fills.is_empty())
}

pub fn reuse_refuse() -> Reject {
    Reject::new(CLIENT_ORDER_ID_REUSE, CLIENT_ORDER_ID_REUSE_MESSAGE)
}

pub type ClientIds = HashSet<ClientIdKey>;
