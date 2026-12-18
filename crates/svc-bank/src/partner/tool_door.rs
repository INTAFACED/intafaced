use service_kit::json::{self, Json};
use service_kit::server::{Request, Response};
use service_kit::time::Instant;

use super::TestPartner;
use super::record::{BASE, on_loopback};
use super::router::{fund_own, set_switches};
use crate::door::inputs;
use crate::errors::Refusal;

const ROUTES: [(&str, &str); 2] = [("/fund", "testPartner.fund"), ("/set", "testPartner.set")];

fn refusal(status: u16, code: &str, message: &str) -> Response {
    Response {
        status,
        body: Json::obj([("error", Json::str(code)), ("message", Json::str(message))]).compact(),
    }
}

fn is_uuid(id: &str) -> bool {
    let b = id.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => *c == b'-',
            _ => c.is_ascii_hexdigit(),
        })
}

pub fn answer(
    partner: Option<&TestPartner>,
    req: &Request<'_>,
    peer: &str,
    service: impl FnOnce() -> Option<String>,
    now: Instant,
) -> Option<Response> {
    let partner = partner?;
    let path = req.url.split_once('?').map_or(req.url, |(p, _)| p);
    let below = path.strip_prefix(BASE)?;
    let (_, call) = ROUTES.iter().find(|(p, _)| *p == below)?;
    if req.method != "POST" {
        return None;
    }
    if !on_loopback(peer) {
        return Some(refusal(403, "test_partner.loopback_only", "loopback only"));
    }
    match service() {
        Some(s) if s != "svc-edge" => {}
        _ => {
            return Some(refusal(
                401,
                "test_partner.unauthenticated",
                "the TEST partner's tool door answers a signed service call only",
            ));
        }
    }
    let Ok(Json::Object(mut fields)) = json::parse(req.body) else {
        return Some(refusal(
            400,
            "test_partner.invalid",
            "the body is one JSON object",
        ));
    };
    let owner = match fields.iter().position(|(k, _)| k == "owner") {
        Some(i) => fields.remove(i).1,
        None => Json::Null,
    };
    let Json::String(owner) = owner else {
        return Some(refusal(400, "test_partner.invalid", "owner: a person's id"));
    };
    if !is_uuid(&owner) {
        return Some(refusal(400, "test_partner.invalid", "owner: a person's id"));
    }
    let input = match inputs::parse(call, Some(&Json::Object(fields))) {
        Ok(Ok(v)) => v,
        Ok(Err(refused)) => return Some(refusal(400, "test_partner.invalid", &refused.message())),
        Err(broken) => return Some(refusal(500, "test_partner.broken", &broken)),
    };
    let out = match *call {
        "testPartner.fund" => fund_own(partner, &owner, &input, now),
        _ => Ok(set_switches(partner, &owner, &input)),
    };
    Some(match out {
        Ok(body) => Response {
            status: 200,
            body: body.compact(),
        },
        Err(Refusal::Bank(e)) => refusal(409, e.row.code, &e.wire_message()),
        Err(Refusal::Trpc(e)) => refusal(500, "test_partner.broken", &format!("{e:?}")),
        Err(Refusal::Other(m)) => refusal(500, "test_partner.broken", &m),
    })
}
