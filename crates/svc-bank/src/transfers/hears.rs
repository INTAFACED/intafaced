//! `OwnerHears` over the network: svc-notify, by the two records in `packages/contracts/src/notify-ways-procedures.ts`.
use super::ports::OwnerHears;
use service_kit::http::{Fetch, HttpRequest};
use service_kit::json::{self, Json};
use service_kit::s2s::CallSigner;
use service_kit::time::{Instant, zod_datetime};

const ASK_MS: u64 = 1_500;

pub struct NotifyHttp {
    base: String,
    signer: CallSigner,
    fetch: Box<dyn Fetch>,
}

impl NotifyHttp {
    pub fn new(base: &str, signer: CallSigner, fetch: Box<dyn Fetch>) -> NotifyHttp {
        NotifyHttp {
            base: base.trim_end_matches('/').to_owned(),
            signer,
            fetch,
        }
    }

    /// The one field of its answer, if that is about this very person.
    fn ask(
        &self,
        path: &str,
        user: &str,
        more: Vec<(&str, Json)>,
        field: &str,
    ) -> Result<Json, String> {
        let mut input = vec![("userId".to_owned(), Json::str(user))];
        input.extend(more.into_iter().map(|(key, value)| (key.to_owned(), value)));
        let body = Json::Object(input).compact();
        let mut headers = self
            .signer
            .sign(&body, "POST", path, "application/json")
            .map_err(|_| "the question to svc-notify could not be signed".to_owned())?;
        headers.push(("content-type".to_owned(), "application/json".to_owned()));
        let res = self
            .fetch
            .fetch(&HttpRequest {
                method: "POST".to_owned(),
                url: format!("{}{path}", self.base),
                headers,
                body: Some(body),
                timeout_ms: Some(ASK_MS),
                refuse_redirect: true,
            })
            .map_err(|_| "svc-notify did not answer".to_owned())?;
        if res.status != 200 {
            return Err(format!("svc-notify answered {}", res.status));
        }
        let said = json::parse(&res.body).map_err(|_| "svc-notify answered no JSON".to_owned())?;
        match said.get("userId") {
            Some(Json::String(who)) if who.eq_ignore_ascii_case(user) => {}
            _ => return Err("svc-notify answered about somebody else".to_owned()),
        }
        said.get(field)
            .cloned()
            .ok_or_else(|| "svc-notify left its answer out".to_owned())
    }
}

impl OwnerHears for NotifyHttp {
    fn since(&self, user: &str, notice: &str) -> Result<Option<i64>, String> {
        match self.ask(
            "/internal/heard",
            user,
            vec![("notice", Json::str(notice))],
            "since",
        )? {
            Json::Null => Ok(None),
            Json::String(at) => zod_datetime(&at, true)
                .map(|at| Some(at.0))
                .ok_or_else(|| "svc-notify named no time".to_owned()),
            _ => Err("svc-notify named no time".to_owned()),
        }
    }

    fn gone(&self, user: &str, from: i64, to: i64) -> Result<bool, String> {
        let between = vec![
            ("from", Json::str(Instant(from).iso())),
            ("to", Json::str(Instant(to).iso())),
        ];
        match self.ask("/internal/way-gone", user, between, "gone")? {
            Json::Bool(gone) => Ok(gone),
            _ => Err("svc-notify did not say whether a way went".to_owned()),
        }
    }
}
