use service_kit::json::Json;
use service_kit::money::format_amount;
use service_kit::schema::Value;
use service_kit::server::{Request, Response};

use crate::cards::issuer::{Issuer, with_credits};
use crate::cards::reads::{HoldReads, test_card_holds};
use crate::cards::terms::{FiguresAsOf, PartnerTerms, Reserve};
use crate::door::BankDoor;
use crate::errors::Refusal;
use crate::partner::record::on_loopback;

pub const BASE: &str = "/test-card-partner";
pub const RECORD_ID: &str = "test-card-partner";
pub const ROUTES: [(&str, &str); 6] = [
    ("GET", "/venue"),
    ("POST", "/balances"),
    ("POST", "/credits"),
    ("POST", "/terms"),
    ("POST", "/holds"),
    ("POST", "/funding"),
];

pub trait RecordHolds {
    fn held(&self, user_id: &str, asset_id: &str) -> Result<Option<String>, Refusal>;
    fn captured(&self, user_id: &str, asset_id: &str) -> Result<Option<String>, Refusal>;
}

pub struct BookHolds<'a>(pub crate::cards::reads::TestCardHolds<'a>);

impl RecordHolds for BookHolds<'_> {
    fn held(&self, user_id: &str, asset_id: &str) -> Result<Option<String>, Refusal> {
        Ok(self.0.figures(user_id, asset_id)?.held)
    }

    fn captured(&self, user_id: &str, asset_id: &str) -> Result<Option<String>, Refusal> {
        let funds = self.0.funds();
        let mut book = self
            .0
            .book
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if book
            .standing(self.0.terms, &funds, user_id, asset_id)
            .is_none()
        {
            return Ok(None);
        }
        let sum: service_kit::money::Amount = book
            .holds
            .values()
            .filter(|h| h.user_id == user_id && h.asset_id == asset_id)
            .map(|h| h.captured)
            .sum();
        Ok(Some(format_amount(sum)))
    }
}

fn error(status: u16, message: &str) -> (u16, Json) {
    (status, Json::obj([("error", Json::str(message))]))
}

fn test(value: Json) -> (u16, Json) {
    (
        200,
        Json::obj([("label", Json::str("TEST")), ("value", value)]),
    )
}

fn opt(v: Option<&String>) -> Json {
    v.cloned().map_or(Json::Null, Json::str)
}

fn terms_json(t: &PartnerTerms) -> Json {
    Json::obj([
        (
            "lossLiability",
            t.loss_liability
                .as_ref()
                .map_or(Json::Null, |(bearer, words)| {
                    Json::obj([
                        ("bearer", Json::str(bearer.clone())),
                        ("terms", Json::str(words.clone())),
                    ])
                }),
        ),
        ("funder", opt(t.funder.as_ref())),
        (
            "reserve",
            match &t.reserve {
                None => Json::Null,
                Some(Reserve::NotRequired) => Json::obj([("required", Json::Bool(false))]),
                Some(Reserve::Required { amount, asset_id }) => Json::obj([
                    ("required", Json::Bool(true)),
                    ("amount", Json::str(amount.clone())),
                    ("assetId", Json::str(asset_id.clone())),
                ]),
            },
        ),
        (
            "programmeFigures",
            t.programme_figures.as_ref().map_or(Json::Null, |f| {
                Json::Object(
                    f.iter()
                        .map(|(asset, (held, captured))| {
                            (
                                asset.clone(),
                                Json::obj([
                                    ("held", Json::str(held.clone())),
                                    ("captured", Json::str(captured.clone())),
                                ]),
                            )
                        })
                        .collect(),
                )
            }),
        ),
        (
            "figuresAsOf",
            match &t.figures_as_of {
                None => Json::Null,
                Some(FiguresAsOf::Now) => Json::str("now"),
                Some(FiguresAsOf::At(at)) => Json::str(at.clone()),
            },
        ),
        ("fundingAssetId", opt(t.funding_asset_id.as_ref())),
        (
            "fundingOffers",
            t.funding_offers.map_or(Json::Null, |o| {
                Json::obj([
                    ("fund", Json::Bool(o.fund)),
                    ("defund", Json::Bool(o.defund)),
                    ("autoReload", Json::Bool(o.auto_reload)),
                ])
            }),
        ),
    ])
}

pub fn answer(
    issuer: &Issuer,
    holds: Option<&dyn RecordHolds>,
    method: &str,
    path: &str,
    body: &Value,
) -> Option<Result<(u16, Json), Refusal>> {
    let partner = issuer.sim_partner()?;
    if path == "/venue" {
        if method != "GET" {
            return Some(Ok(error(405, "GET only")));
        }
        return Some(Ok((
            200,
            Json::obj([
                ("label", Json::str("TEST")),
                (
                    "venue",
                    Json::obj([
                        ("id", Json::str(RECORD_ID)),
                        ("displayName", Json::str(issuer.programme().display_name)),
                    ]),
                ),
            ]),
        )));
    }
    if !ROUTES.iter().any(|(_, p)| *p == path) {
        return Some(Ok(error(404, "no such path")));
    }
    if method != "POST" {
        return Some(Ok(error(405, "POST only")));
    }
    let account = body.get("account");
    if account.get("venueId").as_str() != Some(RECORD_ID) {
        return Some(Ok(error(
            400,
            &format!("account.venueId must be {RECORD_ID}"),
        )));
    }
    let owner = match account.get("owner") {
        Value::String(s) if !s.is_empty() => s.as_str(),
        _ => return Some(Ok(error(400, "account.owner (a user id) is required"))),
    };
    if !matches!(account.get("subAccount"), Value::Null | Value::Undefined) {
        return Some(Ok(error(400, "the card partner keeps no sub-accounts")));
    }
    let book = issuer.sim_book()?;
    let balances = with_credits(partner.balances.as_ref(), owner, &book.credits);
    Some(Ok(match path {
        "/credits" => test(Json::Array(
            book.credits
                .iter()
                .filter(|(_, c)| c.user_id == owner)
                .map(|(_, c)| {
                    Json::obj([
                        ("partnerRef", Json::str(c.partner_ref.clone())),
                        ("assetId", Json::str(c.asset_id.clone())),
                        ("amount", Json::str(format_amount(c.amount))),
                        ("reversed", Json::Bool(c.reversed)),
                    ])
                })
                .collect(),
        )),
        "/terms" => test(terms_json(partner)),
        "/funding" => test(Json::Array(
            book.funding
                .iter()
                .map(|f| {
                    Json::obj([
                        ("requestId", Json::str(f.request_id.clone())),
                        ("kind", Json::str(f.kind.clone())),
                        ("assetId", Json::str(f.asset_id.clone())),
                        ("amount", Json::str(f.amount.clone())),
                        ("threshold", opt(f.threshold.as_ref())),
                        ("partnerRef", Json::str(f.partner_ref.clone())),
                    ])
                })
                .collect(),
        )),
        "/holds" => {
            drop(book);
            let mut value = Vec::new();
            for (asset, _) in balances.iter().flatten() {
                let Some(h) = holds else { continue };
                let held = match h.held(owner, asset) {
                    Ok(v) => v,
                    Err(e) => return Some(Err(e)),
                };
                let captured = match h.captured(owner, asset) {
                    Ok(v) => v,
                    Err(e) => return Some(Err(e)),
                };
                let (Some(held), Some(captured)) = (held, captured) else {
                    continue;
                };
                value.push(Json::obj([
                    ("asset", Json::str(asset.clone())),
                    ("held", Json::str(held)),
                    ("captured", Json::str(captured)),
                ]));
            }
            test(Json::Array(value))
        }
        _ => test(Json::Array(
            balances
                .iter()
                .flatten()
                .map(|(asset, amount)| {
                    Json::obj([
                        ("asset", Json::str(asset.clone())),
                        ("free", Json::str(amount.clone())),
                        ("locked", Json::str("0")),
                        ("total", Json::str(amount.clone())),
                    ])
                })
                .collect(),
        )),
    }))
}

pub fn door(door: &BankDoor, req: &Request<'_>, peer: &str) -> Option<Response> {
    let issuer = &door.cards().issuer;
    issuer.sim_partner()?;
    let path = req.url.split_once('?').map_or(req.url, |(p, _)| p);
    let below = path.strip_prefix(BASE)?;
    if !ROUTES.iter().any(|(m, p)| *m == req.method && *p == below) {
        return None;
    }
    let body = match crate::door::rest::read_body(req) {
        Ok(Value::Undefined) => Value::Null,
        Ok(b) => b,
        Err(res) => return Some(res),
    };
    if !on_loopback(peer) {
        return Some(Response {
            status: 403,
            body: Json::obj([("error", Json::str("loopback only"))]).compact(),
        });
    }
    let answered = door.cards_deps(door.now(), |d| {
        let holds = test_card_holds(d, &door.cards().holds).map(BookHolds);
        answer(
            issuer,
            holds.as_ref().map(|h| h as &dyn RecordHolds),
            req.method,
            below,
            &body,
        )
    })?;
    Some(match answered {
        Ok((status, out)) => Response {
            status,
            body: out.compact(),
        },
        Err(e) => {
            let message = match e {
                Refusal::Bank(b) => b.message,
                Refusal::Trpc(t) => t.message,
                Refusal::Other(m) => m,
            };
            Response {
                status: 500,
                body: Json::obj([
                    ("statusCode", Json::int(500)),
                    ("error", Json::str("Internal Server Error")),
                    ("message", Json::str(message)),
                ])
                .compact(),
            }
        }
    })
}
