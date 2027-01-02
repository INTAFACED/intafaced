//! One signed local service call. Only a positive answer or an explicit
//! refusal is decisive. A lost reply is read by repeating the same reference.
use super::{Json, Sale, field};
use service_kit::{
    http::{Fetch, HttpRequest, UreqFetch},
    money::{format_amount, parse_amount},
    s2s::CallSigner,
};
use std::collections::BTreeMap;

pub(crate) struct Shop {
    port: u16,
    sign: CallSigner,
}
pub(super) enum Reply {
    Yes(Json),
    No,
    Unclear,
}

impl Shop {
    pub(crate) fn setting(env: &BTreeMap<String, String>) -> Option<Self> {
        let port = super::super::client::port(env.get("BANK_TEST_SALES_URL")).ok()??;
        let secret = env.get("BANK_TEST_SALES_SIGNING")?;
        if secret.len() < 32 {
            return None;
        }
        Some(Self {
            port,
            sign: CallSigner::new(
                "svc-bank",
                "svc-get-paid",
                secret,
                crate::partner_account::wire::own_key(env).ok()?,
            ),
        })
    }
    // The wallet till may be open before this version of card checkout is there.
    pub(crate) fn ready(&self) -> bool {
        UreqFetch::new()
            .fetch(&HttpRequest {
                method: "GET".into(),
                url: format!("http://127.0.0.1:{}/ready", self.port),
                headers: vec![],
                body: None,
                timeout_ms: Some(800),
                refuse_redirect: true,
            })
            .ok()
            .filter(|r| r.ok())
            .and_then(|r| service_kit::json::parse(&r.body).ok())
            .is_some_and(|v| {
                field(&v, "status") == "ok"
                    && field(&v, "service") == "svc-get-paid"
                    && v.get("cardCheckout") == Some(&Json::Bool(true))
            })
    }
    /// One signed call and what it says, with its status. None: nobody knows whether it arrived.
    pub(crate) fn call(&self, target: &str, body: &Json) -> Option<(u16, Json)> {
        let body = body.compact();
        let mut headers = self
            .sign
            .sign(&body, "POST", target, "application/json")
            .ok()?;
        headers.push(("content-type".into(), "application/json".into()));
        let response = UreqFetch::new()
            .fetch(&HttpRequest {
                method: "POST".into(),
                url: format!("http://127.0.0.1:{}{target}", self.port),
                headers,
                body: Some(body),
                timeout_ms: Some(2500),
                refuse_redirect: true,
            })
            .ok()?;
        let said = service_kit::json::parse(&response.body).ok()?;
        Some((response.status, said))
    }
    pub(super) fn send(&self, s: &Sale, action: &str) -> Reply {
        let id = Json::str(&s.id);
        let amount = Json::str(format_amount(s.amount()));
        let body = match action {
            "hold" => Json::obj([
                ("code", Json::str(&s.code)),
                ("ref", id),
                ("buyer", Json::str(&s.buyer)),
                ("amount", amount),
            ]),
            "paid" | "declined" => Json::obj([("ref", id), ("outcome", Json::str(action))]),
            "back" => Json::obj([("ref", id), ("id", Json::str(&s.back)), ("amount", amount)]),
            _ => return Reply::Unclear,
        };
        let target = format!(
            "/s2s/v1/sales/{}",
            if matches!(action, "paid" | "declined") {
                "settle"
            } else {
                action
            }
        );
        let Some((status, v)) = self.call(&target, &body) else {
            return Reply::Unclear;
        };
        if action == "hold"
            && matches!(status, 400 | 404 | 409)
            && matches!(
                field(&v, "code"),
                "get_paid.shut"
                    | "get_paid.not_found"
                    | "get_paid.other_amount"
                    | "get_paid.yourself"
            )
        {
            return Reply::No;
        }
        if (200..300).contains(&status)
            && field(&v, "ref") == s.id
            && field(&v, "code") == s.code
            && parse_amount(field(&v, "amount")).ok() == Some(s.amount())
            && !field(&v, "payment").is_empty()
            && !field(&v, "seller").is_empty()
            && field(&v, "seller") != s.buyer
            && s.payment
                .as_deref()
                .is_none_or(|p| p == field(&v, "payment"))
            && s.seller.as_deref().is_none_or(|p| p == field(&v, "seller"))
            && (action != "back" || parse_amount(field(&v, "back")).ok() == Some(s.amount()))
        {
            return Reply::Yes(v);
        }
        Reply::Unclear
    }
}
