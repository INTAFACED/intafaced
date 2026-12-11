//! The one seam every outgoing call goes through: `fetch`, as the TypeScript clients call it. The clients build the exact
//! request (method, URL, the headers they set, body) and read status and body; `UreqFetch` puts it on the wire, and tests
//! put a fake or a recorder in its place.

use std::sync::Arc;
use std::time::Duration;

/// One outgoing request, as a client builds it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpRequest {
    pub method: String,
    pub url: String,
    /// The headers the client sets, in the order it sets them (the transport may add its own, as `fetch` does).
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
    /// `AbortSignal.timeout(ms)` or a client's own timer: the whole exchange, body included.
    pub timeout_ms: Option<u64>,
    /// `redirect: 'error'`: a redirect is a failure instead of being followed.
    pub refuse_redirect: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpResponse {
    pub status: u16,
    pub body: String,
}

impl HttpResponse {
    /// `response.ok`.
    pub fn ok(&self) -> bool {
        (200..=299).contains(&self.status)
    }
}

/// Why no response came back. `message` is what `fetch` would have thrown, as near as a different HTTP stack allows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FetchError {
    pub message: String,
}

/// What a thrown `fetch` says: `fetch failed` (undici's `TypeError`), or the timeout's `DOMException`.
pub const FETCH_FAILED: &str = "fetch failed";
pub const TIMED_OUT: &str = "The operation was aborted due to timeout";

pub trait Fetch: Send + Sync {
    fn fetch(&self, req: &HttpRequest) -> Result<HttpResponse, FetchError>;
}

/// The Fetch standard's redirect statuses: the ones `redirect: 'error'` turns into a network error.
const REDIRECT_STATUSES: [u16; 5] = [301, 302, 303, 307, 308];

/// undici's own limits when no signal is set: five minutes for the headers and five for the body.
const UNDICI_DEFAULT: Duration = Duration::from_secs(300);

/// How long an idle kept-alive connection is reused: under Node's default `keepAliveTimeout` (5 s), so no request is sent
/// on a connection a Node service is closing as idle. ureq's own default (15 s) let a call land on such a socket and fail
/// as `fetch failed` (intafaced#12840: svc-agents' freeze read from svc-identity, refused `owner_freeze_unread`).
pub const POOL_IDLE: Duration = Duration::from_secs(4);

/// The TLS every outgoing call speaks: rustls on aws-lc-rs, whose key exchange offers the hybrid post-quantum group
/// X25519MLKEM768 first, so a connection recorded today cannot be read by a later quantum computer. It sends an X25519
/// share beside it, so a far end without ML-KEM agrees X25519 exactly as before: nothing fails closed (intafaced#12935).
/// Every `ureq` agent a service makes takes this; with no provider set, ureq would panic (no `ring` is compiled in).
pub fn tls_config() -> ureq::tls::TlsConfig {
    ureq::tls::TlsConfig::builder()
        .unversioned_rustls_crypto_provider(crypto_provider())
        .build()
}

/// The rustls crypto `tls_config` hands to ureq: aws-lc-rs's, with its groups in the order X25519MLKEM768, X25519,
/// secp256r1, secp384r1. aws-lc-rs's own default lists the hybrid group last, so a hello would carry an X25519 share
/// alone and every far end would agree X25519; first, the hello carries a hybrid share and an X25519 share beside it.
pub fn crypto_provider() -> Arc<rustls::crypto::CryptoProvider> {
    use rustls::crypto::aws_lc_rs::kx_group::{SECP256R1, SECP384R1, X25519, X25519MLKEM768};
    Arc::new(rustls::crypto::CryptoProvider {
        kx_groups: vec![X25519MLKEM768, X25519, SECP256R1, SECP384R1],
        ..rustls::crypto::aws_lc_rs::default_provider()
    })
}

/// The real wire.
pub struct UreqFetch {
    agent: ureq::Agent,
}

impl Default for UreqFetch {
    fn default() -> Self {
        Self::new()
    }
}

impl UreqFetch {
    pub fn new() -> UreqFetch {
        let agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .user_agent("node")
            .max_idle_age(POOL_IDLE)
            .tls_config(tls_config())
            .build()
            .new_agent();
        UreqFetch { agent }
    }

    /// The agent's TLS, for the test that proves every call offers the hybrid group.
    pub fn tls(&self) -> &ureq::tls::TlsConfig {
        self.agent.config().tls_config()
    }
}

impl Fetch for UreqFetch {
    fn fetch(&self, req: &HttpRequest) -> Result<HttpResponse, FetchError> {
        let failed = |e: ureq::Error| FetchError {
            message: match e {
                ureq::Error::Timeout(_) => TIMED_OUT.to_owned(),
                _ => FETCH_FAILED.to_owned(),
            },
        };
        let mut builder = ureq::http::Request::builder()
            .method(req.method.as_str())
            .uri(req.url.as_str());
        for (name, value) in &req.headers {
            builder = builder.header(name.as_str(), value.as_str());
        }
        let request = builder
            .body(req.body.clone().unwrap_or_default().into_bytes())
            .map_err(|_| FetchError {
                message: FETCH_FAILED.to_owned(),
            })?;
        let mut config = self.agent.configure_request(request);
        config = match req.timeout_ms {
            Some(ms) => config.timeout_global(Some(Duration::from_millis(ms))),
            None => config
                .timeout_recv_response(Some(UNDICI_DEFAULT))
                .timeout_recv_body(Some(UNDICI_DEFAULT)),
        };
        if req.refuse_redirect {
            // ureq 3 hands back the redirect itself with `max_redirects(0)`, error flag or not (#10069), so the status
            // is checked here: `fetch` with `redirect: 'error'` throws on every redirect status the standard names.
            config = config.max_redirects(0);
        }
        let mut response = self.agent.run(config.build()).map_err(failed)?;
        let status = response.status().as_u16();
        if req.refuse_redirect && REDIRECT_STATUSES.contains(&status) {
            return Err(FetchError {
                message: FETCH_FAILED.to_owned(),
            });
        }
        let bytes = response
            .body_mut()
            .with_config()
            .limit(u64::MAX)
            .read_to_vec()
            .map_err(failed)?;
        Ok(HttpResponse {
            status,
            body: String::from_utf8_lossy(&bytes).into_owned(),
        })
    }
}
