use super::Receiver;
use hmac::{Hmac, Mac};
use service_kit::{
    http::{Fetch, HttpRequest, UreqFetch},
    json::{self, Json},
};
use sha2::Sha256;

pub(super) fn port(value: Option<&String>) -> Result<Option<u16>, String> {
    let Some(v) = value.filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    let bad = || "Test checkout needs a local issuer".to_owned();
    let port = v
        .trim_end_matches('/')
        .strip_prefix("http://127.0.0.1:")
        .ok_or_else(bad)?
        .parse::<u16>()
        .map_err(|_| bad())?;
    if port == 0 || v.trim_end_matches('/') != format!("http://127.0.0.1:{port}") {
        return Err(bad());
    }
    Ok(Some(port))
}

impl Receiver {
    pub(super) fn send(&self, event: Json) -> Option<Json> {
        let port = self.1?;
        let stamp = crate::door::system_now().0 / 1000;
        let body = event.compact();
        let mut mac = Hmac::<Sha256>::new_from_slice(&self.0).ok()?;
        mac.update(format!("{stamp}.{body}").as_bytes());
        let signature = format!("t={stamp},v1={:x}", mac.finalize().into_bytes());
        let response = UreqFetch::new()
            .fetch(&HttpRequest {
                method: "POST".into(),
                url: format!("http://127.0.0.1:{port}/events"),
                headers: vec![
                    ("content-type".into(), "application/json".into()),
                    ("issuer-signature".into(), signature),
                ],
                body: Some(body),
                timeout_ms: Some(5000),
                refuse_redirect: true,
            })
            .ok()?;
        if !response.ok() {
            return None;
        }
        json::parse(&response.body).ok()
    }
}

impl Receiver {
    pub(crate) fn ready(&self) -> bool {
        let Some(port) = self.1 else { return false };
        UreqFetch::new()
            .fetch(&HttpRequest {
                method: "GET".into(),
                url: format!("http://127.0.0.1:{port}/health"),
                headers: vec![],
                body: None,
                timeout_ms: Some(800),
                refuse_redirect: true,
            })
            .is_ok_and(|r| {
                r.ok()
                    && json::parse(&r.body).ok().and_then(|v| v.get("ok").cloned())
                        == Some(Json::Bool(true))
            })
    }
}
