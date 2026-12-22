use service_kit::json::Json;
use service_kit::server::Response;
use service_kit::time::Instant;

use crate::cards::issuer::Issuer;
use crate::cards::terms::{PartnerTerms, Reserve};
use crate::door::BankDoor;
use crate::errors::Refusal;
use crate::partner::{TestPartner, label};

fn status(s: &str) -> Json {
    Json::obj([("status", Json::str(s))])
}

pub fn read(partner: Option<&TestPartner>, card: Option<&PartnerTerms>, now: Instant) -> Json {
    let mut partners = Vec::new();
    if partner.is_some() {
        partners.push(Json::obj([
            ("partner", Json::str("bank")),
            ("label", Json::str(label())),
            ("test", Json::Bool(true)),
            ("reserve", status("not_known")),
        ]));
    }
    if let Some(terms) = card {
        let reserve = match (&terms.reserve, terms.figures_as_of_at(now)) {
            (None, _) | (_, None) => status("not_known"),
            (Some(Reserve::Required { amount, asset_id }), Some(at)) => Json::obj([
                ("status", Json::str("reported")),
                ("assetId", Json::str(asset_id.clone())),
                ("amount", Json::str(amount.clone())),
                ("asOf", Json::str(at.iso())),
            ]),
            (Some(Reserve::NotRequired), Some(_)) => status("none"),
        };
        partners.push(Json::obj([
            ("partner", Json::str("card")),
            (
                "label",
                Json::str(if terms.test {
                    "TEST partner card"
                } else {
                    "Card partner"
                }),
            ),
            ("test", Json::Bool(terms.test)),
            ("reserve", reserve),
        ]));
    }
    Json::obj([
        ("asOf", Json::str(now.iso())),
        ("partners", Json::Array(partners)),
    ])
}

pub fn card_terms_or_none(issuer: &Issuer) -> Result<Option<PartnerTerms>, Refusal> {
    match issuer.partner_terms() {
        Ok(t) => Ok(Some(t)),
        Err(Refusal::Bank(e)) if e.row.code == "bank.no_card_issuer" => Ok(None),
        Err(e) => Err(e),
    }
}

pub fn door(door: &BankDoor) -> Response {
    let now = door.now();
    match card_terms_or_none(&door.cards().issuer) {
        Ok(card) => Response {
            status: 200,
            body: read(door.partner().partner.as_ref(), card.as_ref(), now).compact(),
        },
        Err(e) => {
            let (code, message) = match &e {
                Refusal::Bank(b) => (Some(b.row.code), b.message.clone()),
                Refusal::Trpc(t) => (None, t.message.clone()),
                Refusal::Other(m) => (None, m.clone()),
            };
            let mut fields = vec![("statusCode", Json::int(500))];
            if let Some(code) = code {
                fields.push(("code", Json::str(code)));
            }
            fields.push(("error", Json::str("Internal Server Error")));
            fields.push(("message", Json::str(message)));
            Response {
                status: 500,
                body: Json::Object(fields.into_iter().map(|(k, v)| (k.to_owned(), v)).collect())
                    .compact(),
            }
        }
    }
}
