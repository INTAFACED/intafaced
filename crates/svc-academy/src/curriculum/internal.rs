use service_kit::s2s::{self, Mode};
use service_kit::s2s_verify::{self, BodyBind, Incoming, ServiceVerifier};
use service_kit::server::{Request, Response};

use super::links;

pub const PATH: &str = "/internal/curriculum";
pub const CALLERS: [&str; 1] = ["svc-agents"];

pub struct ServiceAuth {
    pub secret: String,
    pub body_bind: BodyBind,
    pub keys: Option<(ServiceVerifier, Mode)>,
}

impl ServiceAuth {
    pub fn unwired() -> ServiceAuth {
        ServiceAuth {
            secret: String::new(),
            body_bind: BodyBind::AcceptBoth,
            keys: None,
        }
    }

    pub fn from_env(
        secret: &str,
        body_bind: &str,
        mode: &str,
        keyring: Option<&str>,
        kid: Option<&str>,
        key: Option<&str>,
    ) -> Result<ServiceAuth, String> {
        let parsed = s2s::s2s_from_env(mode, keyring, kid, key, "svc-academy")?;
        let keys = match (parsed.mode, keyring) {
            (Some(mode), Some(ring)) => Some((
                ServiceVerifier::new(
                    "svc-academy",
                    &s2s::parse_keyring(ring)?,
                    s2s::system_seconds,
                )?,
                mode,
            )),
            _ => None,
        };
        Ok(ServiceAuth {
            secret: secret.to_owned(),
            body_bind: if body_bind == "require" {
                BodyBind::Require
            } else {
                BodyBind::AcceptBoth
            },
            keys,
        })
    }
}

pub fn route(auth: &ServiceAuth, req: &Request<'_>) -> Option<Response> {
    let path = req.url.split_once('?').map_or(req.url, |(p, _)| p);
    if path != PATH || !matches!(req.method, "GET" | "HEAD") {
        return None;
    }
    Some(answer(auth, req, s2s::system_seconds()))
}

pub fn answer(auth: &ServiceAuth, req: &Request<'_>, now: i64) -> Response {
    let incoming = Incoming {
        method: req.method,
        url: req.url,
        headers: req.headers,
        body: Some(req.body.as_bytes()),
    };
    let (verifier, mode) = match &auth.keys {
        Some((v, m)) => (Some(v), *m),
        None => (None, Mode::Dual),
    };
    let caller = s2s_verify::verify_request(
        &incoming,
        verifier,
        Some(&auth.secret),
        mode,
        auth.body_bind,
        now,
    )
    .service;
    match caller {
        Some(c) if CALLERS.contains(&c.as_str()) => Response {
            status: 200,
            body: links::coach_spine_json().compact(),
        },
        _ => Response {
            status: 401,
            body: r#"{"error":"service credentials required","code":"academy.unauthenticated"}"#
                .to_owned(),
        },
    }
}
