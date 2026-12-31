use super::{journal, life::Notice};
use crate::{cards::Deps, partner::record::on_loopback};
use hmac::{Hmac, Mac};
use service_kit::{
    json::{self, Json},
    server::{Request, Response},
    time::Instant,
    trpc::header,
};
use sha2::Sha256;
use std::collections::BTreeMap;

pub(crate) struct Receiver(
    pub(super) Vec<u8>,
    pub(super) Option<u16>,
    pub(super) Option<super::sale::Shop>,
);

impl Receiver {
    pub(crate) fn setting(env: &BTreeMap<String, String>) -> Result<Option<Self>, String> {
        match env.get("RAIL_ISSUER").map(String::as_str) {
            None | Some("") => return Ok(None),
            Some("stand-in")
                if matches!(env.get("APP_ENV").map(String::as_str), Some("dev" | "test"))
                    && !service_kit::posture::is_production_posture(env) => {}
            _ => return Err("No approved card provider".into()),
        }
        let path = env
            .get("RAIL_ISSUER_SECRET_FILE")
            .ok_or("Missing issuer signing file")?;
        let bytes = std::fs::read(path).map_err(|_| "Cannot read issuer signing file")?;
        if bytes.len() < 32 {
            return Err("Invalid issuer signing file".into());
        }
        Ok(Some(Self(
            bytes,
            super::client::port(env.get("RAIL_ISSUER_URL"))?,
            super::sale::Shop::setting(env),
        )))
    }

    pub(crate) fn checkout(&self) -> bool {
        self.2.as_ref().is_some_and(|shop| shop.ready())
    }
    fn verified(&self, signature: &str, raw: &str, now: Instant) -> Option<()> {
        let (stamp, digest) = signature.strip_prefix("t=")?.split_once(",v1=")?;
        if stamp.len() != 10
            || now.0.div_euclid(1000).abs_diff(stamp.parse().ok()?) > 300
            || digest.len() != 64
        {
            return None;
        }
        let bytes = digest
            .as_bytes()
            .as_chunks::<2>()
            .0
            .iter()
            .map(|p| u8::from_str_radix(std::str::from_utf8(p).ok()?, 16).ok())
            .collect::<Option<Vec<_>>>()?;
        let mut mac = Hmac::<Sha256>::new_from_slice(&self.0).ok()?;
        mac.update(stamp.as_bytes());
        mac.update(b".");
        mac.update(raw.as_bytes());
        mac.verify_slice(&bytes).ok()
    }

    pub(crate) fn respond(&self, d: &Deps<'_>, req: &Request<'_>, peer: &str) -> Response {
        let no = |status| Response {
            status,
            body: "{}".to_owned(),
        };
        if !on_loopback(peer)
            || req.method != "POST"
            || req.body.len() > 8192
            || header(req, "issuer-signature")
                .and_then(|s| self.verified(&s, req.body, d.now()))
                .is_none()
        {
            return no(401);
        }
        let Ok(v) = json::parse(req.body) else {
            return no(400);
        };
        let Some(e) = Event::read(&v, req.body) else {
            return no(400);
        };
        match journal::receive(d, &e) {
            Ok(Some(answer)) => Response {
                status: 200,
                body: answer.compact(),
            },
            Ok(None) => no(409),
            Err(_) => no(503),
        }
    }
}

#[derive(Clone, Copy)]
pub(super) struct Event<'a> {
    pub card: &'a str,
    pub id: &'a str,
    pub purchase: &'a str,
    pub kind: &'a str,
    pub event: Notice,
    pub cents: i64,
    pub at: i64,
    pub answer_by: i64,
    pub raw: &'a str,
    pub online: bool,
    pub merchant: Option<&'a str>,
    pub category: Option<&'a str>,
    pub country: Option<&'a str>,
}
fn field<'a>(v: &'a Json, key: &str) -> Option<&'a str> {
    if let Some(Json::String(s)) = v.get(key) {
        Some(s)
    } else {
        None
    }
}
fn flag(v: &Json, key: &str) -> Option<bool> {
    if let Some(Json::Bool(b)) = v.get(key) {
        Some(*b)
    } else {
        None
    }
}
fn id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 96
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}
impl<'a> Event<'a> {
    pub(super) fn read(v: &'a Json, raw: &'a str) -> Option<Self> {
        let card = field(v, "card")?;
        let key = field(v, "id")?;
        let kind = field(v, "is")?;
        let minor = field(v, "minor")?;
        if card.len() != 36
            || !card.bytes().enumerate().all(|(i, b)| {
                if matches!(i, 8 | 13 | 18 | 23) {
                    b == b'-'
                } else {
                    b.is_ascii_hexdigit()
                }
            })
            || field(v, "currency")? != "USD"
            || minor.len() > 15
            || minor.starts_with('0')
            || !minor.bytes().all(|c| c.is_ascii_digit())
        {
            return None;
        }
        let purchase = match (kind, v.get("ask")) {
            ("ask", _) | ("cleared", Some(Json::Null)) => key,
            (_, Some(Json::String(s))) => s.as_str(),
            _ => return None,
        };
        if !id(purchase)
            || (if kind == "advice" {
                key != format!("advice:{purchase}")
            } else if kind == "released" && key == format!("expire:{purchase}") {
                false
            } else {
                !id(key)
            })
        {
            return None;
        }
        let mut online = false;
        let event = match kind {
            "ask" => {
                let shop = v.get("shop")?;
                online = flag(shop, "online")?;
                for k in ["name", "category", "country"] {
                    let value = field(shop, k)?;
                    if value.trim().is_empty() || value.len() > 120 {
                        return None;
                    }
                }
                Notice::Ask(false)
            }
            "advice" => Notice::Advice(flag(v, "approved")?),
            "cleared" => Notice::Clear(flag(v, "last")?),
            "released" => Notice::Release,
            "refund" => Notice::Refund,
            "dispute" => Notice::Dispute,
            "won" => Notice::Won,
            "lost" => Notice::Lost,
            _ => return None,
        };
        Some(Self {
            card,
            id: key,
            purchase,
            kind,
            event,
            cents: minor.parse().ok()?,
            at: v.get("at")?.as_whole()?,
            answer_by: v.get("answerBy")?.as_whole()?,
            raw,
            online,
            merchant: v.get("shop").and_then(|shop| field(shop, "name")),
            country: v.get("shop").and_then(|shop| field(shop, "country")),
            category: v.get("shop").and_then(|shop| field(shop, "category")),
        })
    }
}
