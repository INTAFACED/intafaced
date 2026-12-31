use std::sync::Arc;
use std::time::Duration;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpRequest {
    pub method: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
    pub timeout_ms: Option<u64>,
    pub refuse_redirect: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpResponse {
    pub status: u16,
    pub body: String,
}

impl HttpResponse {
    pub fn ok(&self) -> bool {
        (200..=299).contains(&self.status)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FetchError {
    pub message: String,
}

pub const FETCH_FAILED: &str = "fetch failed";
pub const TIMED_OUT: &str = "The operation was aborted due to timeout";

pub trait Fetch: Send + Sync {
    fn fetch(&self, req: &HttpRequest) -> Result<HttpResponse, FetchError>;
}

const REDIRECT_STATUSES: [u16; 5] = [301, 302, 303, 307, 308];

const UNDICI_DEFAULT: Duration = Duration::from_secs(300);

pub const POOL_IDLE: Duration = Duration::from_secs(4);

pub fn tls_config() -> ureq::tls::TlsConfig {
    ureq::tls::TlsConfig::builder()
        .unversioned_rustls_crypto_provider(crypto_provider())
        .build()
}

pub fn crypto_provider() -> Arc<rustls::crypto::CryptoProvider> {
    use rustls::crypto::aws_lc_rs::kx_group::{SECP256R1, SECP384R1, X25519, X25519MLKEM768};
    Arc::new(rustls::crypto::CryptoProvider {
        kx_groups: vec![X25519MLKEM768, X25519, SECP256R1, SECP384R1],
        ..rustls::crypto::aws_lc_rs::default_provider()
    })
}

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
        // An adapter pinned to this computer must stay here even when
        // this process inherited a proxy for other destinations.
        let local = request.uri().host().is_some_and(loopback);
        let mut config = self.agent.configure_request(request);
        if local {
            config = config.proxy(None);
        }
        config = match req.timeout_ms {
            Some(ms) => config.timeout_global(Some(Duration::from_millis(ms))),
            None => config
                .timeout_recv_response(Some(UNDICI_DEFAULT))
                .timeout_recv_body(Some(UNDICI_DEFAULT)),
        };
        if req.refuse_redirect {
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

fn loopback(host: &str) -> bool {
    host.trim_end_matches('.').eq_ignore_ascii_case("localhost")
        || host
            .trim_matches(['[', ']'])
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| ip.to_canonical().is_loopback())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;

    #[test]
    fn a_local_adapter_does_not_use_the_agents_proxy() {
        assert!(loopback("[::1]"));
        assert!(loopback("localhost"));
        assert!(!loopback("localhost.example.org"));
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let address = server.server_addr().to_ip().unwrap();
        let proxy = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let proxy_url = format!("http://{}", proxy.server_addr());
        let fetch = UreqFetch {
            agent: ureq::Agent::config_builder()
                .proxy(Some(ureq::Proxy::new(&proxy_url).unwrap()))
                .build()
                .new_agent(),
        };
        let worker = std::thread::spawn(move || {
            let request = server
                .recv_timeout(Duration::from_secs(3))
                .unwrap()
                .unwrap();
            request
                .respond(tiny_http::Response::from_string("local"))
                .unwrap();
        });
        let response = fetch
            .fetch(&HttpRequest {
                method: "GET".into(),
                url: format!("http://{address}/health"),
                headers: vec![],
                body: None,
                timeout_ms: Some(2000),
                refuse_redirect: true,
            })
            .unwrap();
        assert_eq!(response.body, "local");
        worker.join().unwrap();
        assert!(proxy.try_recv().unwrap().is_none());
    }
}
