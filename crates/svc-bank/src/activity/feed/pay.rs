use std::collections::BTreeMap;

use service_kit::http::{Fetch, HttpRequest};
use service_kit::json::{self, Json};
use service_kit::s2s::{CallSigner, js_length};

use super::service::{PayAddresses, is_uuid};

pub const PATH: &str = "/internal/withdrawals/addresses";
pub const MAX: usize = 500;
const TIMEOUT_MS: u64 = 3_000;

pub struct PayHttp {
    base: Option<String>,
    signer: CallSigner,
    fetch: Box<dyn Fetch>,
}

fn base_of(pay_url: Option<&str>) -> Option<String> {
    let url = url::Url::parse(pay_url?).ok()?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    let href = url.as_str();
    Some(href.strip_suffix('/').unwrap_or(href).to_owned())
}

impl PayHttp {
    pub fn new(pay_url: Option<&str>, signer: CallSigner, fetch: Box<dyn Fetch>) -> PayHttp {
        PayHttp {
            base: base_of(pay_url),
            signer,
            fetch,
        }
    }
}

fn read_reply(body: &str, asked: &[String]) -> Option<BTreeMap<String, String>> {
    let Json::Object(top) = json::parse(body).ok()? else {
        return None;
    };
    if top.len() != 1 {
        return None;
    }
    let Some(Json::Array(rows)) = top
        .first()
        .filter(|(k, _)| k == "addresses")
        .map(|(_, v)| v)
    else {
        return None;
    };
    if rows.len() > MAX {
        return None;
    }
    let mut out = BTreeMap::new();
    for r in rows {
        let Json::Object(fields) = r else {
            return None;
        };
        if fields
            .iter()
            .any(|(k, _)| k != "withdrawalId" && k != "address")
        {
            return None;
        }
        let (Some(Json::String(id)), Some(Json::String(address))) =
            (r.get("withdrawalId"), r.get("address"))
        else {
            return None;
        };
        let n = js_length(address);
        if !is_uuid(id) || !(1..=256).contains(&n) {
            return None;
        }
        if !asked.contains(id) {
            return None;
        }
        out.insert(id.clone(), address.clone());
    }
    Some(out)
}

impl PayAddresses for PayHttp {
    fn addresses_for(
        &self,
        user_id: &str,
        withdrawal_ids: &[String],
    ) -> Option<BTreeMap<String, String>> {
        if withdrawal_ids.is_empty() {
            return Some(BTreeMap::new());
        }
        let base = self.base.as_ref()?;
        if self.signer.s2s.is_none() && js_length(&self.signer.legacy_secret) < 32 {
            return None;
        }
        let mut ids: Vec<String> = Vec::new();
        for id in withdrawal_ids {
            if !ids.contains(id) {
                ids.push(id.clone());
            }
        }
        let user_len = js_length(user_id);
        if !(1..=128).contains(&user_len) || ids.len() > MAX || !ids.iter().all(|i| is_uuid(i)) {
            return None;
        }
        let body = Json::obj([
            ("userId", Json::str(user_id)),
            (
                "withdrawalIds",
                Json::Array(ids.iter().cloned().map(Json::String).collect()),
            ),
        ])
        .compact();
        let mut headers = vec![
            ("content-type".to_owned(), "application/json".to_owned()),
            ("cache-control".to_owned(), "no-store".to_owned()),
        ];
        headers.extend(
            self.signer
                .sign(&body, "POST", PATH, "application/json")
                .ok()?,
        );
        let response = self
            .fetch
            .fetch(&HttpRequest {
                method: "POST".to_owned(),
                url: format!("{base}{PATH}"),
                headers,
                body: Some(body),
                timeout_ms: Some(TIMEOUT_MS),
                refuse_redirect: true,
            })
            .ok()?;
        if !response.ok() {
            return None;
        }
        read_reply(&response.body, &ids)
    }
}
