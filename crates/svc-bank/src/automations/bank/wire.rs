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

/// "Takes a number once, for ever": under a number it has had, this partner moves nothing a second time, however late the request comes.
/// Whoever connects a partner has to state it. Where it isn't stated, or a number is only good for a day, a payment or refund without an
/// answer is looked up and never sent again.
pub(super) fn once_for_ever(answer: &Json) -> bool {
    answer.get("numbers") == Some(&Json::str("ever"))
}

pub struct Bank {
    port: u16,
    key: Vec<u8>,
    /// What the market says, beside what the partner says.
    pub(super) rate: Option<super::rate::Rate>,
}

pub(crate) fn field<'a>(v: &'a Json, name: &str) -> Result<&'a str, Refusal> {
    if let Some(Json::String(s)) = v.get(name) {
        Ok(s)
    } else {
        Err(unavailable())
    }
}
// Only the local test stack owns this port pair and this signing file.
// Keep the ordinary test harness separate from the tools-only stack.
fn stack_target(env: &BTreeMap<String, String>, port: u16) -> bool {
    let read = |name: &str| env.get(name).map_or("", String::as_str);
    let state = std::path::Path::new(read("LOCAL_STACK_STATE"));
    if read("APP_ENV") != "dev"
        || read("NODE_ENV") != "development"
        || read("HTTP_HOST") != "127.0.0.1"
        || !state.is_absolute()
        || state.join("data/test-transfer-bank.signing").as_os_str()
            != read("RAIL_BANK_SECRET_FILE")
    {
        return false;
    }
    let Some(service) = read("HTTP_PORT").parse::<u16>().ok() else {
        return false;
    };
    // tooling/scripts/local-test-facts.mjs allocates four full stacks and twelve compact blocks.
    (0..=3).any(|n| service == 14509 + n * 1000 && port == 14527 + n * 1000)
        || (0..12).any(|n| service == 22007 + n * 500 && port == 22025 + n * 500)
}

#[cfg(unix)]
fn stack_key(path: &std::path::Path) -> Option<Vec<u8>> {
    use std::os::unix::fs::MetadataExt;
    let data = path.parent()?;
    let owner = data.metadata().ok()?.uid();
    for dir in [data, data.parent()?] {
        let entry = dir.symlink_metadata().ok()?;
        if !entry.is_dir()
            || entry.uid() != owner
            || entry.mode() & 0o022 != 0
            || dir.canonicalize().ok()? != dir
        {
            return None;
        }
    }
    let entry = path.symlink_metadata().ok()?;
    if !entry.is_file()
        || entry.uid() != owner
        || entry.nlink() != 1
        || entry.mode() & 0o077 != 0
        || entry.len() != 32
    {
        return None;
    }
    let bytes = std::fs::read(path).ok()?;
    (bytes.len() == 32).then_some(bytes)
}

#[cfg(not(unix))]
fn stack_key(_: &std::path::Path) -> Option<Vec<u8>> {
    None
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
            || !matches!(read("BANK_TEST_PARTNER_WRITES"), "" | "tools")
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
        let rate = super::rate::Rate::setting(env)?;
        if read("BANK_TEST_PARTNER_WRITES") == "tools" {
            if !stack_target(env, port) {
                return Err(bad());
            }
            return Ok(
                stack_key(std::path::Path::new(read("RAIL_BANK_SECRET_FILE"))).map(|key| Self {
                    port,
                    key,
                    rate,
                }),
            );
        }
        let key = std::fs::read(read("RAIL_BANK_SECRET_FILE")).map_err(|_| bad())?;
        if key.len() != 32 {
            return Err(bad());
        }
        Ok(Some(Self { port, key, rate }))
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

#[cfg(test)]
mod tests {
    use super::{BTreeMap, Bank, stack_target};
    #[test]
    fn only_the_stack_pair_is_recognised_for_tools() {
        let env = BTreeMap::from(
            [
                ("APP_ENV", "dev"),
                ("NODE_ENV", "development"),
                ("HTTP_HOST", "127.0.0.1"),
                ("HTTP_PORT", "14509"),
                ("LOCAL_STACK_STATE", "/test-stack"),
                ("BANK_TEST_PARTNER", "test"),
                ("BANK_TEST_PARTNER_WRITES", "tools"),
                ("RAIL_BANK", "stand-in"),
                ("RAIL_BANK_URL", "http://127.0.0.1:14527"),
                (
                    "RAIL_BANK_SECRET_FILE",
                    "/test-stack/data/test-transfer-bank.signing",
                ),
            ]
            .map(|(k, v)| (k.to_owned(), v.to_owned())),
        );
        assert!(stack_target(&env, 14527));
        assert!(!stack_target(&env, 15527));
        let mut compact = env.clone();
        compact.insert("HTTP_PORT".into(), "22007".into());
        assert!(stack_target(&compact, 22025));
        for (name, value) in [
            ("APP_ENV", "production"),
            ("NODE_ENV", "production"),
            ("BANK_TEST_PARTNER", "other"),
            ("HTTP_HOST", "example.org"),
            ("LOCAL_STACK_PUBLIC_ORIGIN", "https://example.org"),
            ("BANK_TEST_PARTNER_WRITES", "people"),
            ("RAIL_BANK_URL", "https://example.org"),
            ("RAIL_BANK_URL", "http://127.0.0.1:14526"),
            (
                "RAIL_BANK_SECRET_FILE",
                "/test-stack/data/test-card-issuer.signing",
            ),
        ] {
            let mut other = env.clone();
            other.insert(name.into(), value.into());
            assert!(Bank::setting(&other).is_err(), "{name}");
        }
    }
}
