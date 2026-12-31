//! The bank process knows no wallet or internal user id. A lost reply is
//! recovered by the immutable occurrence reference, never another transfer.
use super::{Refusal, unavailable};
use hmac::{Hmac, Mac};
use service_kit::{
    http::{Fetch, HttpRequest, UreqFetch},
    json::{self, Json},
};
use sha2::Sha256;
use std::collections::BTreeMap;
type Tag = Hmac<Sha256>;

pub struct Bank {
    pub(crate) monthly: bool,
    port: u16,
    key: Vec<u8>,
}

pub(crate) fn field<'a>(v: &'a Json, name: &str) -> Result<&'a str, Refusal> {
    if let Some(Json::String(s)) = v.get(name) {
        Ok(s)
    } else {
        Err(unavailable())
    }
}
impl Bank {
    pub(crate) fn setting(env: &BTreeMap<String, String>) -> Result<Option<Self>, String> {
        let read = |name: &str| env.get(name).map_or("", String::as_str);
        if read("RAIL_BANK").is_empty() {
            return Ok(None);
        }
        let bad = || "No approved bank transfer provider".to_string();
        if read("RAIL_BANK") != "stand-in"
            || !matches!(read("APP_ENV"), "dev" | "test")
            || read("BANK_TEST_PARTNER") != "test"
            || !read("LOCAL_STACK_PUBLIC_ORIGIN").is_empty()
            || !read("BANK_TEST_PARTNER_WRITES").is_empty()
            || service_kit::posture::is_production_posture(env)
        {
            return Err(bad());
        }
        let url = read("RAIL_BANK_URL");
        let port = url
            .strip_prefix("http://127.0.0.1:")
            .and_then(|s| s.parse::<u16>().ok())
            .filter(|p| *p > 0 && url == format!("http://127.0.0.1:{p}"))
            .ok_or_else(bad)?;
        let key = std::fs::read(read("RAIL_BANK_SECRET_FILE")).map_err(|_| bad())?;
        if key.len() != 32 {
            return Err(bad());
        }
        Ok(Some(Self {
            port,
            key,
            monthly: read("BANK_MONTHLY_BILLS") == "on",
        }))
    }
    fn tag(&self, body: &str) -> Result<Tag, Refusal> {
        let mut tag = Tag::new_from_slice(&self.key).map_err(|_| unavailable())?;
        tag.update(body.as_bytes());
        Ok(tag)
    }
    pub(crate) fn ask(&self, query: Json) -> Result<Json, Refusal> {
        let stamp = crate::door::system_now().0 / 1000;
        let body = query.compact();
        let auth = format!(
            "{stamp}.{:x}",
            self.tag(&format!("{stamp}.{body}"))?
                .finalize()
                .into_bytes()
        );
        let reply = UreqFetch::new()
            .fetch(&HttpRequest {
                method: "POST".into(),
                url: format!("http://127.0.0.1:{}/bank", self.port),
                headers: vec![
                    ("content-type".into(), "application/json".into()),
                    ("bank-signature".into(), auth.clone()),
                ],
                body: Some(body),
                timeout_ms: Some(2000),
                refuse_redirect: true,
            })
            .map_err(|_| unavailable())?;
        if !reply.ok() || reply.body.len() > 65536 {
            return Err(unavailable());
        }
        let wrapper = json::parse(&reply.body).map_err(|_| unavailable())?;
        let signature = field(&wrapper, "signature")?;
        if signature.len() != 64 {
            return Err(unavailable());
        }
        let mac = signature
            .as_bytes()
            .as_chunks::<2>()
            .0
            .iter()
            .map(|pair| u8::from_str_radix(std::str::from_utf8(pair).ok()?, 16).ok())
            .collect::<Option<Vec<_>>>()
            .ok_or_else(unavailable)?;
        let raw = field(&wrapper, "body")?;
        self.tag(&format!("reply.{auth}.{raw}"))?
            .verify_slice(&mac)
            .map_err(|_| unavailable())?;
        json::parse(raw).map_err(|_| unavailable())
    }
}
