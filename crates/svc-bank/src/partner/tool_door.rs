//! The stack's own tools' door to the TEST partner (intafaced#12422): `POST /test-partner/fund` pays TEST money into one
//! person's partner balance once per `fundId`, and `POST /test-partner/set` changes one person's TEST partner switches.
//! Each takes `owner` (the person's id) beside the body `testPartner.fund` or `testPartner.set` takes, checked by the
//! same schema, and answers what that call answers.
//!
//! On a stack people reach on a public name (`BANK_TEST_PARTNER_WRITES=tools`) this is the only way to fund or switch,
//! so the beta's grant (`tooling/beta/beta-invited.mjs`) lands and a person's own session cannot add to it. Mounted only
//! with the TEST partner, which refuses to start outside dev or test. A caller off loopback is refused (403), then a call
//! no service signed, or svc-edge signed, is refused (401): the edge never forwards a `/test-...` path, and a person
//! holds no service key.

use service_kit::json::{self, Json};
use service_kit::server::{Request, Response};
use service_kit::time::Instant;

use super::TestPartner;
use super::record::{BASE, on_loopback};
use super::router::{fund_own, set_switches};
use crate::door::inputs;
use crate::errors::Refusal;

/// The tool door's routes below [`BASE`], each with the call whose input and answer it shares.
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

/// The door's answer, or `None` for a request that is not one of its routes (or a stack with no TEST partner).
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
