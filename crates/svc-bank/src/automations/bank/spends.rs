//! Payments out of people's own wallets, which svc-personal-pay keeps: `packages/personal-pay-contract/src/spends.ts` says what each call does. Every one of
//! them can be asked again: it does nothing twice and says what became of it.
use service_kit::{
    http::{Fetch, HttpRequest},
    json::{self, Json},
    s2s::CallSigner,
};

/// Longer than that service waits for a change before it answers.
const WITHIN_MS: u64 = 13_000;

pub struct Spends {
    base: String,
    signer: CallSigner,
    fetch: Box<dyn Fetch>,
}
pub(super) enum Said {
    Yes(Json),
    /// A clear no, by its name. Nothing was done.
    No(String),
    /// Nobody knows.
    Nothing,
}
impl Spends {
    pub fn new(url: &str, signer: CallSigner, fetch: Box<dyn Fetch>) -> Self {
        Self {
            base: url.strip_suffix('/').unwrap_or(url).to_owned(),
            signer,
            fetch,
        }
    }
    /// `what`: empty for an offer, otherwise `/seen`, `/off`, `/said`, `/refund` or `/refund-signed`.
    pub(super) fn ask(&self, what: &str, body: String) -> Said {
        let target = format!("/s2s/v1/spends{what}");
        let Ok(mut headers) = self.signer.sign(&body, "POST", &target, "application/json") else {
            return Said::Nothing;
        };
        headers.push(("content-type".to_owned(), "application/json".to_owned()));
        let Ok(reply) = self.fetch.fetch(&HttpRequest {
            method: "POST".into(),
            url: format!("{}{target}", self.base),
            headers,
            body: Some(body),
            timeout_ms: Some(WITHIN_MS),
            refuse_redirect: true,
        }) else {
            return Said::Nothing;
        };
        let Ok(said) = json::parse(&reply.body) else {
            return Said::Nothing;
        };
        if reply.ok() {
            return Said::Yes(said);
        }
        match (reply.status, said.get("code")) {
            // A name that isn't one of its own says that somebody else answered.
            (400..=499, Some(Json::String(code))) if code.starts_with("personal_pay.") => {
                Said::No(code.clone())
            }
            _ => Said::Nothing,
        }
    }
}
