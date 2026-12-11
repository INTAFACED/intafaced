use crate::access::Refused;
use crate::json::{self, Json};
use crate::server::{Request, Response};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrpcError {
    pub code: &'static str,
    pub message: String,
    pub intafaced_code: Option<String>,
    pub cause: Option<String>,
    pub preview: Option<Box<Preview>>,
    pub spend: Option<Box<SpendFigures>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpendFigures {
    pub asset_id: String,
    pub available: String,
    pub on_hold: String,
    pub in_earn: Option<String>,
}

impl SpendFigures {
    pub fn to_json(&self) -> Json {
        Json::obj([
            ("assetId", Json::str(self.asset_id.clone())),
            ("available", Json::str(self.available.clone())),
            ("onHold", Json::str(self.on_hold.clone())),
            ("inEarn", self.in_earn.clone().map_or(Json::Null, Json::str)),
        ])
    }
}

pub const PREVIEW_REFUSAL_CODE: &str = "preview.engine_not_built";
pub const PREVIEW_LABEL: &str = "Preview · sample data";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Preview {
    pub engine: String,
    pub action: String,
}

impl Preview {
    pub fn new(engine: impl Into<String>, action: impl Into<String>) -> Preview {
        Preview {
            engine: engine.into(),
            action: action.into(),
        }
    }

    pub fn to_json(&self) -> Json {
        Json::obj([
            ("kind", Json::str("preview")),
            ("code", Json::str(PREVIEW_REFUSAL_CODE)),
            ("engine", Json::str(self.engine.clone())),
            ("action", Json::str(self.action.clone())),
            ("label", Json::str(PREVIEW_LABEL)),
        ])
    }

    pub fn refuse(self) -> TrpcError {
        TrpcError {
            code: "PRECONDITION_FAILED",
            message: format!("{PREVIEW_REFUSAL_CODE} — {}:{}", self.engine, self.action),
            intafaced_code: None,
            cause: Some(PREVIEW_REFUSAL_CODE.to_owned()),
            preview: Some(Box::new(self)),
            spend: None,
        }
    }
}

impl TrpcError {
    pub fn plain(code: &'static str, message: impl Into<String>) -> TrpcError {
        TrpcError {
            code,
            message: message.into(),
            intafaced_code: None,
            cause: None,
            preview: None,
            spend: None,
        }
    }

    pub fn caused(
        code: &'static str,
        message: impl Into<String>,
        cause: impl Into<String>,
    ) -> TrpcError {
        TrpcError {
            code,
            message: message.into(),
            intafaced_code: None,
            cause: Some(cause.into()),
            preview: None,
            spend: None,
        }
    }

    pub fn guard(refused: Refused) -> TrpcError {
        let code = if refused.code == "mfa.required" {
            "UNAUTHORIZED"
        } else {
            "FORBIDDEN"
        };
        TrpcError {
            code,
            message: refused.message,
            intafaced_code: Some(refused.code.clone()),
            cause: Some(refused.code),
            preview: None,
            spend: None,
        }
    }

    pub fn unauthenticated() -> TrpcError {
        TrpcError::plain("UNAUTHORIZED", "Authentication required")
    }
}

pub fn codes(code: &str) -> (i64, u16) {
    match code {
        "BAD_REQUEST" => (-32600, 400),
        "UNAUTHORIZED" => (-32001, 401),
        "FORBIDDEN" => (-32003, 403),
        "NOT_FOUND" => (-32004, 404),
        "METHOD_NOT_SUPPORTED" => (-32005, 405),
        "CONFLICT" => (-32009, 409),
        "PRECONDITION_FAILED" => (-32012, 412),
        "TOO_MANY_REQUESTS" => (-32029, 429),
        "SERVICE_UNAVAILABLE" => (-32603, 503),
        _ => (-32603, 500),
    }
}

pub fn ok(data: Option<Json>) -> Response {
    let result = match data {
        Some(d) => Json::obj([("data", d)]),
        None => Json::Object(Vec::new()),
    };
    Response {
        status: 200,
        body: Json::obj([("result", result)]).compact(),
    }
}

pub fn render(e: &TrpcError, path: &str, request_id: &str, service: &str, dev: bool) -> Response {
    let (rpc, status) = codes(e.code);
    let mut data = vec![
        ("code".to_owned(), Json::str(e.code)),
        ("httpStatus".to_owned(), Json::int(i64::from(status))),
    ];
    if dev {
        data.push((
            "stack".to_owned(),
            Json::str(format!("TRPCError: {}\n    at {service} (Rust)", e.message)),
        ));
    }
    data.push(("path".to_owned(), Json::str(path)));
    data.push(("requestId".to_owned(), Json::str(request_id)));
    if let Some(code) = &e.intafaced_code {
        data.push(("intafacedCode".to_owned(), Json::str(code.clone())));
    }
    if let Some(code) = &e.cause {
        data.push((
            "cause".to_owned(),
            Json::obj([("code", Json::str(code.clone()))]),
        ));
    }
    if let Some(preview) = &e.preview {
        data.push(("preview".to_owned(), preview.to_json()));
    }
    if let Some(spend) = &e.spend {
        data.push(("spend".to_owned(), spend.to_json()));
    }
    let body = Json::obj([(
        "error",
        Json::obj([
            ("message", Json::str(e.message.clone())),
            ("code", Json::int(rpc)),
            ("data", Json::Object(data)),
        ]),
    )]);
    Response {
        status,
        body: body.compact(),
    }
}

pub fn route(url: &str) -> Option<(String, &str)> {
    let (path_part, query) = url.split_once('?').unwrap_or((url, ""));
    let raw = path_part
        .strip_prefix("/trpc/")
        .filter(|p| !p.contains('/'))?;
    Some((percent_decode(raw, false), query))
}

pub fn route_not_found(req: &Request<'_>) -> Response {
    let body = Json::obj([
        (
            "message",
            Json::str(format!("Route {}:{} not found", req.method, req.url)),
        ),
        ("error", Json::str("Not Found")),
        ("statusCode", Json::int(404)),
    ]);
    Response {
        status: 404,
        body: body.compact(),
    }
}

pub fn check_method(method: &str, is_query: bool, path: &str) -> Result<(), TrpcError> {
    match (method, is_query) {
        ("GET", true) | ("POST", false) => Ok(()),
        ("GET" | "POST", _) => {
            let (m, k) = if method == "GET" {
                ("GET", "mutation")
            } else {
                ("POST", "query")
            };
            Err(TrpcError::plain(
                "METHOD_NOT_SUPPORTED",
                format!("Unsupported {m}-request to {k} procedure at path \"{path}\""),
            ))
        }
        (other, _) => Err(TrpcError::plain(
            "METHOD_NOT_SUPPORTED",
            format!("Unsupported {other}-request"),
        )),
    }
}

pub fn no_procedure(path: &str) -> TrpcError {
    TrpcError::plain(
        "NOT_FOUND",
        format!("No procedure found on path \"{path}\""),
    )
}

pub fn header(req: &Request<'_>, name: &str) -> Option<String> {
    let values: Vec<&str> = req
        .headers
        .iter()
        .filter(|(k, _)| k == name)
        .map(|(_, v)| v.as_str())
        .collect();
    (!values.is_empty()).then(|| values.join(", "))
}

pub fn read_input(req: &Request<'_>, query: &str) -> Result<Option<Json>, TrpcError> {
    let raw = match req.method {
        "GET" => query_param(query, "input"),
        _ => (!req.body.is_empty()).then(|| req.body.to_owned()),
    };
    match raw {
        None => Ok(None),
        Some(text) => json::parse(&text)
            .map(Some)
            .map_err(|e| TrpcError::plain("BAD_REQUEST", e.message)),
    }
}

pub fn query_param(query: &str, name: &str) -> Option<String> {
    query.split('&').find_map(|pair| {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        (percent_decode(k, true) == name).then(|| percent_decode(v, true))
    })
}

pub fn percent_decode(s: &str, plus_is_space: bool) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while let Some(&c) = b.get(i) {
        let hex = |at: usize| b.get(at).and_then(|h| char::from(*h).to_digit(16));
        match c {
            b'%' => match (hex(i + 1), hex(i + 2)) {
                (Some(h), Some(l)) => {
                    out.push(u8::try_from(h * 16 + l).unwrap_or(b'?'));
                    i += 3;
                    continue;
                }
                _ => out.push(c),
            },
            b'+' if plus_is_space => out.push(b' '),
            _ => out.push(c),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_query_values_as_url_search_params_does() {
        assert_eq!(
            query_param("input=%7B%22a%22%3A1%7D&x=1", "input").as_deref(),
            Some("{\"a\":1}")
        );
        assert_eq!(
            query_param("input=a+b%2", "input").as_deref(),
            Some("a b%2")
        );
        assert_eq!(query_param("x=1", "input"), None);
    }

    #[test]
    fn a_two_factor_refusal_is_unauthorized_and_the_rest_forbidden() {
        let r = |code: &str| Refused {
            message: "m".to_owned(),
            code: code.to_owned(),
        };
        assert_eq!(TrpcError::guard(r("mfa.required")).code, "UNAUTHORIZED");
        assert_eq!(TrpcError::guard(r("scope.denied")).code, "FORBIDDEN");
    }

    #[test]
    fn a_preview_refusal_is_precondition_failed_with_the_refusal_on_data_preview() {
        let e = Preview::new("bank.loan_schedule", "change_repayment_date").refuse();
        assert_eq!(
            render(&e, "loans.changeRepaymentDate", "r-1", "svc-bank", false).body,
            "{\"error\":{\"message\":\"preview.engine_not_built — bank.loan_schedule:change_repayment_date\",\
             \"code\":-32012,\"data\":{\"code\":\"PRECONDITION_FAILED\",\"httpStatus\":412,\
             \"path\":\"loans.changeRepaymentDate\",\"requestId\":\"r-1\",\
             \"cause\":{\"code\":\"preview.engine_not_built\"},\"preview\":{\"kind\":\"preview\",\
             \"code\":\"preview.engine_not_built\",\"engine\":\"bank.loan_schedule\",\
             \"action\":\"change_repayment_date\",\"label\":\"Preview · sample data\"}}}}"
        );
        assert_eq!(
            TrpcError::caused("PRECONDITION_FAILED", "m", "x").preview,
            None
        );
    }
}
