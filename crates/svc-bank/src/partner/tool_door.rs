use service_kit::json::{self, Json};
use service_kit::server::{Request, Response};
use service_kit::time::Instant;

use super::TestPartner;
use super::record::{BASE, on_loopback};
use super::router::{fund_own, set_switches};
use crate::door::inputs;
use crate::errors::Refusal;

const ROUTES: [(&str, &str); 2] = [("/fund", "testPartner.fund"), ("/set", "testPartner.set")];
/// `own_moves::standing`: what a person has in Spending while money moves. Read by the stack's tools and by nobody else.
const STANDING: &str = "/standing";
/// `own_moves::home`: what lies free in Spending goes to the person's own wallet.
const HOME: &str = "/home";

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

/// Exactly a move's name, its wallet and its amount. What they may be is checked where the move is made; the id goes into a query before that.
fn is_move(fields: &[(String, Json)]) -> bool {
    fields.len() == 3
        && ["moveId", "wallet", "amount"].iter().all(|key| {
            fields.iter().any(
                |(k, v)| matches!(v, Json::String(s) if k == key && (k != "moveId" || is_uuid(s))),
            )
        })
}

pub fn answer(
    partner: Option<&TestPartner>,
    req: &Request<'_>,
    peer: &str,
    service: impl FnOnce() -> Option<String>,
    standing: impl FnOnce(&TestPartner, &str, &Json) -> Result<Json, Refusal>,
    home: impl FnOnce(&str, &Json) -> Result<Json, Refusal>,
    now: Instant,
) -> Option<Response> {
    let partner = partner?;
    let path = req.url.split_once('?').map_or(req.url, |(p, _)| p);
    let below = path.strip_prefix(BASE)?;
    let call = ROUTES.iter().find(|(p, _)| *p == below).map(|(_, c)| *c);
    if call.is_none() && below != STANDING && below != HOME {
        return None;
    }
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
    let out = if let Some(call) = call {
        let input = match inputs::parse(call, Some(&Json::Object(fields))) {
            Ok(Ok(v)) => v,
            Ok(Err(refused)) => {
                return Some(refusal(400, "test_partner.invalid", &refused.message()));
            }
            Err(broken) => return Some(refusal(500, "test_partner.broken", &broken)),
        };
        match call {
            "testPartner.fund" => fund_own(partner, &owner, &input, now),
            _ => Ok(set_switches(partner, &owner, &input)),
        }
    } else if below == HOME {
        if !is_move(&fields) {
            return Some(refusal(
                400,
                "test_partner.invalid",
                "expected moveId, wallet and amount",
            ));
        }
        home(&owner, &Json::Object(fields))
    } else {
        let valid = match fields.as_slice() {
            [] => true,
            [(k, Json::Bool(true))] => k == "open",
            [(k, v)] if k == "since" => v.as_whole().is_some_and(|n| n > 0),
            [(k, Json::Object(_))] => k == "restore",
            _ => false,
        };
        if !valid {
            return Some(refusal(
                400,
                "test_partner.invalid",
                "expected open, since or restore",
            ));
        }
        standing(partner, &owner, &Json::Object(fields))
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
