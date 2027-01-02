use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::time::{Duration, Instant as Clock};

use crate::json::Json;
use crate::metrics::{self, GaugeSample, Labels, Metrics};
use crate::telemetry::{Logger, Started, Telemetry};

pub const SOCKET_PEER: &str = "x-intafaced-socket-peer";

pub struct Request<'a> {
    pub method: &'a str,
    pub url: &'a str,
    pub headers: &'a [(String, String)],
    pub body: &'a str,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Response {
    pub status: u16,
    pub body: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reply {
    pub response: Response,
    pub content_type: Option<&'static str>,
    pub headers: Vec<(&'static str, String)>,
}

impl From<Response> for Reply {
    fn from(response: Response) -> Reply {
        Reply {
            response,
            content_type: None,
            headers: Vec::new(),
        }
    }
}

pub trait Door: Sync {
    fn next_request_id(&self) -> String;
    fn handle_as(&self, req: &Request<'_>, request_id: &str) -> Response;
    fn handle_from(&self, req: &Request<'_>, request_id: &str, peer: &str) -> Response {
        let _ = peer;
        self.handle_as(req, request_id)
    }
    fn reply_from(&self, req: &Request<'_>, request_id: &str, peer: &str) -> Reply {
        self.handle_from(req, request_id, peer).into()
    }
    fn status(&self, req: &Request<'_>) -> Option<Response> {
        let _ = req;
        None
    }
    fn metrics(&self) -> Option<&Metrics> {
        None
    }
    fn gauges(&self) -> Result<Vec<GaugeSample>, String> {
        Ok(Vec::new())
    }
}

#[derive(Debug, Default)]
pub struct RequestIds(AtomicU64);

impl RequestIds {
    pub fn new() -> RequestIds {
        RequestIds(AtomicU64::new(0))
    }

    pub fn next(&self) -> String {
        let mut n = self.0.fetch_add(1, Ordering::Relaxed).saturating_add(1);
        let mut digits = Vec::new();
        while n > 0 {
            digits.push(char::from_digit(u32::try_from(n % 36).unwrap_or(0), 36).unwrap_or('0'));
            n /= 36;
        }
        format!("req-{}", digits.iter().rev().collect::<String>())
    }
}

pub const WORKERS: usize = 16;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Answer {
    pub status: u16,
    pub content_type: &'static str,
    pub body: String,
    pub headers: Vec<(&'static str, String)>,
}

pub struct App<D: Door> {
    pub wire: D,
    pub service_name: String,
    pub ready_body: String,
}

const FASTIFY_JSON: &str = "application/json; charset=utf-8";

impl<D: Door> App<D> {
    pub fn route(
        &self,
        method: &str,
        url: &str,
        headers: &[(String, String)],
        body: &str,
        request_id: &str,
    ) -> Answer {
        self.route_from(method, url, headers, body, request_id, "")
    }

    pub fn route_from(
        &self,
        method: &str,
        url: &str,
        headers: &[(String, String)],
        body: &str,
        request_id: &str,
        peer: &str,
    ) -> Answer {
        let path = url.split_once('?').map_or(url, |(p, _)| p);
        let json = |status: u16, body: String| Answer {
            status,
            content_type: FASTIFY_JSON,
            body,
            headers: Vec::new(),
        };
        if matches!(method, "GET" | "HEAD")
            && path == metrics::METRICS_PATH
            && let Some(registry) = self.wire.metrics()
        {
            let extra = self
                .wire
                .gauges()
                .map(|g| metrics::render_gauges(&g, &self.service_name))
                .unwrap_or_default();
            return Answer {
                status: 200,
                content_type: metrics::PROMETHEUS_CONTENT_TYPE,
                body: registry.render() + &extra,
                headers: Vec::new(),
            };
        }
        if matches!(method, "GET" | "HEAD") && matches!(path, "/health" | "/ready") {
            let req = Request {
                method,
                url,
                headers,
                body,
            };
            if let Some(res) = self.wire.status(&req) {
                return json(res.status, res.body);
            }
        }
        if matches!(method, "GET" | "HEAD") {
            if path == "/health" {
                let body = Json::obj([
                    ("ok", Json::Bool(true)),
                    ("service", Json::str(self.service_name.clone())),
                ]);
                return json(200, body.compact());
            }
            if path == "/ready" {
                return json(200, self.ready_body.clone());
            }
        }
        let reply = self.wire.reply_from(
            &Request {
                method,
                url,
                headers,
                body,
            },
            request_id,
            peer,
        );
        let res = reply.response;
        Answer {
            status: res.status,
            content_type: reply.content_type.unwrap_or(if path.starts_with("/trpc/") {
                "application/json"
            } else {
                FASTIFY_JSON
            }),
            body: res.body,
            headers: reply.headers,
        }
    }

    pub fn observe(&self, method: &str, status: u16, elapsed: Duration) {
        if let Some(registry) = self.wire.metrics() {
            registry.observe(
                &Labels {
                    service: self.service_name.clone(),
                    module: metrics::MODULE_LOCAL.to_owned(),
                    method: metrics::method_label(method),
                    status: metrics::status_class(status).to_owned(),
                    outcome: "none".to_owned(),
                },
                elapsed.as_secs_f64(),
            );
        }
    }
}

struct WakeWatcher<'a>(&'a (Mutex<bool>, Condvar));

impl Drop for WakeWatcher<'_> {
    fn drop(&mut self) {
        *self.0.0.lock().unwrap_or_else(PoisonError::into_inner) = true;
        self.0.1.notify_all();
    }
}

const STOP_POLL: Duration = Duration::from_millis(250);

pub fn serve<D: Door>(
    server: &tiny_http::Server,
    app: &App<D>,
    log: &Logger,
    telemetry: &Telemetry,
    stop: &Arc<AtomicBool>,
) {
    let done = (Mutex::new(false), Condvar::new());
    std::thread::scope(|outer| {
        outer.spawn(|| {
            let mut finished = done.0.lock().unwrap_or_else(PoisonError::into_inner);
            while !*finished {
                if stop.load(Ordering::SeqCst) {
                    for _ in 0..WORKERS {
                        server.unblock();
                    }
                    return;
                }
                let (guard, _) = done
                    .1
                    .wait_timeout(finished, STOP_POLL)
                    .unwrap_or_else(PoisonError::into_inner);
                finished = guard;
            }
        });
        let _wake = WakeWatcher(&done);
        std::thread::scope(|workers| {
            for _ in 0..WORKERS {
                workers.spawn(|| {
                    while !stop.load(Ordering::SeqCst) {
                        match server.recv() {
                            Ok(req) => answer(req, app, log, telemetry),
                            Err(_) if stop.load(Ordering::SeqCst) => break,
                            Err(e) => {
                                log.error(vec![("err", Json::str(e.to_string()))], "accept failed");
                                std::thread::sleep(Duration::from_millis(50));
                            }
                        }
                    }
                });
            }
        });
    });
}

/// An address as our own log may show it: which call it was. Whose, and the code of something, are in the parts with a digit, a capital or a
/// sign in them, and in what stands behind the question mark.
fn logged_path(url: &str) -> String {
    let path = url.split_once('?').map_or(url, |(path, _)| path);
    path.split('/')
        .map(|part| {
            let word = part.len() <= 64
                && part
                    .chars()
                    .all(|c| c.is_ascii_alphabetic() || matches!(c, '.' | '-' | '_'));
            let version = matches!(part, "v1" | "v2" | "v3");
            if word || version { part } else { "…" }
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn answer<D: Door>(mut req: tiny_http::Request, app: &App<D>, log: &Logger, telemetry: &Telemetry) {
    let started = Clock::now();
    let request_id = app.wire.next_request_id();
    let method = req.method().as_str().to_owned();
    let url = req.url().to_owned();
    let mut headers: Vec<(String, String)> = req
        .headers()
        .iter()
        .map(|h| {
            (
                h.field.as_str().as_str().to_ascii_lowercase(),
                h.value.as_str().to_owned(),
            )
        })
        .filter(|(name, _)| name != SOCKET_PEER)
        .collect();
    let remote = req
        .remote_addr()
        .map(ToString::to_string)
        .unwrap_or_default();
    if let Some(peer) = req.remote_addr() {
        headers.push((SOCKET_PEER.to_owned(), peer.ip().to_string()));
    }
    log.info(
        vec![
            ("reqId", Json::str(request_id.clone())),
            (
                "req",
                Json::obj([
                    ("method", Json::str(method.clone())),
                    ("url", Json::str(logged_path(&url))),
                    ("remoteAddress", Json::str(remote)),
                ]),
            ),
        ],
        "incoming request",
    );
    let traceparent = headers
        .iter()
        .find(|(k, _)| k == "traceparent")
        .map(|(_, v)| v.clone());
    let span = telemetry
        .enabled()
        .then(|| Started::begin(traceparent.as_deref()));
    let mut bytes = Vec::new();
    // tiny_http hands us a bounded, complete body. Never route a prefix if a reader fails.
    if req.as_reader().read_to_end(&mut bytes).is_err() {
        app.observe(&method, 400, started.elapsed());
        let _ = req.respond(tiny_http::Response::empty(400));
        return;
    }
    let body = String::from_utf8_lossy(&bytes);
    let peer = req
        .remote_addr()
        .map(|a| a.ip().to_string())
        .unwrap_or_default();
    let out = app.route_from(&method, &url, &headers, &body, &request_id, &peer);
    let status = out.status;
    let content = if method == "HEAD" {
        Vec::new()
    } else {
        out.body.clone().into_bytes()
    };
    let mut response = tiny_http::Response::from_data(content).with_status_code(status);
    if let Ok(h) = tiny_http::Header::from_bytes("content-type", out.content_type) {
        response = response.with_header(h);
    }
    for (name, value) in &out.headers {
        if let Ok(h) = tiny_http::Header::from_bytes(name.as_bytes(), value.as_bytes()) {
            response = response.with_header(h);
        }
    }
    if method == "HEAD"
        && let Ok(h) = tiny_http::Header::from_bytes("content-length", out.body.len().to_string())
    {
        response = response.with_header(h);
    }
    app.observe(&method, status, started.elapsed());
    if let Err(e) = req.respond(response) {
        log.warn(
            vec![
                ("reqId", Json::str(request_id.clone())),
                ("err", Json::str(e.to_string())),
            ],
            "response not sent",
        );
    }
    if let Some(span) = span {
        telemetry.record(span.end(&method, &logged_path(&url), status));
    }
    let ms = started.elapsed().as_secs_f64();
    #[expect(
        clippy::float_arithmetic,
        reason = "a log line's response time, not money"
    )]
    let ms = ms * 1000.0;
    log.info(
        vec![
            ("reqId", Json::str(request_id)),
            (
                "res",
                Json::obj([("statusCode", Json::int(i64::from(status)))]),
            ),
            ("responseTime", Json::Number(ms)),
        ],
        "request completed",
    );
}

#[cfg(test)]
mod tests {
    #![allow(
        clippy::unwrap_used,
        clippy::expect_used,
        reason = "a test: a failure is the point"
    )]
    use std::io::{Read as _, Write as _};
    use std::net::TcpStream;

    use super::*;
    use crate::http::{Fetch, UreqFetch};

    struct Sink(Arc<Mutex<Vec<u8>>>);

    impl std::io::Write for Sink {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(buf);
            Ok(buf.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    struct Plain(RequestIds);

    impl Door for Plain {
        fn next_request_id(&self) -> String {
            self.0.next()
        }
        fn handle_as(&self, _req: &Request<'_>, _request_id: &str) -> Response {
            Response {
                status: 200,
                body: "{}".to_owned(),
            }
        }
    }

    #[test]
    fn serve_answers_requests_and_shuts_down_cleanly_without_accept_error_logs() {
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let addr = server.server_addr().to_ip().unwrap();
        let app = App {
            wire: Plain(RequestIds::new()),
            service_name: "svc-test".to_owned(),
            ready_body: "{}".to_owned(),
        };
        let logged = Arc::new(Mutex::new(Vec::new()));
        let log = Logger::new("error", Box::new(Sink(Arc::clone(&logged))));
        let fetch: Arc<dyn Fetch> = Arc::new(UreqFetch::new());
        let telemetry = Telemetry::start(false, "svc-test", "", "test", fetch, log.clone());
        let stop = Arc::new(AtomicBool::new(false));

        let stopped_elapsed = std::thread::scope(|s| {
            let handle = s.spawn(|| serve(&server, &app, &log, &telemetry, &stop));
            let mut conn = TcpStream::connect(addr).unwrap();
            conn.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
            conn.write_all(b"GET /health HTTP/1.1\r\nhost: svc-test\r\nconnection: close\r\n\r\n")
                .unwrap();
            let mut reply = String::new();
            conn.read_to_string(&mut reply).unwrap();
            assert!(reply.starts_with("HTTP/1.1 200"), "{reply:?}");
            assert!(
                reply.contains(r#"{"ok":true,"service":"svc-test"}"#),
                "{reply:?}"
            );

            let stopping = Clock::now();
            stop.store(true, Ordering::SeqCst);
            handle.join().unwrap();
            stopping.elapsed()
        });

        assert!(
            stopped_elapsed < Duration::from_secs(1),
            "shutdown took {stopped_elapsed:?}"
        );
        let text = String::from_utf8_lossy(&logged.lock().unwrap()).into_owned();
        assert!(
            !text.contains("accept failed"),
            "unexpected error logs on shutdown: {text}"
        );
    }

    // Keeps: a log line is about the call, never about the person.
    #[test]
    fn the_log_says_which_call_it_was_and_not_what_was_asked_for() {
        for (asked, logged) in [
            (
                "/trpc/cards.list?input=%7B%22userId%22%3A1%7D",
                "/trpc/cards.list",
            ),
            ("/v1/links/hY7kQ2mNpR4sTv8w", "/v1/links/…"),
            (
                "/v1/people/someone@example.com/x?token=abc",
                "/v1/people/…/x",
            ),
            ("/health", "/health"),
        ] {
            assert_eq!(logged_path(asked), logged);
        }

        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let addr = server.server_addr().to_ip().unwrap();
        let app = App {
            wire: Plain(RequestIds::new()),
            service_name: "svc-test".to_owned(),
            ready_body: "{}".to_owned(),
        };
        let logged = Arc::new(Mutex::new(Vec::new()));
        let log = Logger::new("info", Box::new(Sink(Arc::clone(&logged))));
        let fetch: Arc<dyn Fetch> = Arc::new(UreqFetch::new());
        let telemetry = Telemetry::start(false, "svc-test", "", "test", fetch, log.clone());
        let stop = Arc::new(AtomicBool::new(false));
        std::thread::scope(|s| {
            let handle = s.spawn(|| serve(&server, &app, &log, &telemetry, &stop));
            let mut conn = TcpStream::connect(addr).unwrap();
            conn.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
            conn.write_all(b"GET /v1/links/hY7kQ2mNpR4sTv8w?token=planted HTTP/1.1\r\nhost: svc-test\r\nconnection: close\r\n\r\n")
                .unwrap();
            let mut reply = String::new();
            conn.read_to_string(&mut reply).unwrap();
            stop.store(true, Ordering::SeqCst);
            handle.join().unwrap();
        });
        let text = String::from_utf8_lossy(&logged.lock().unwrap()).into_owned();
        assert!(text.contains("/v1/links/…"), "{text}");
        assert!(
            !text.contains("hY7kQ2mNpR4sTv8w") && !text.contains("planted"),
            "{text}"
        );
    }

    #[test]
    fn serve_exits_immediately_when_stop_is_already_set() {
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let app = App {
            wire: Plain(RequestIds::new()),
            service_name: "svc-test".to_owned(),
            ready_body: "{}".to_owned(),
        };
        let log = Logger::new("error", Box::new(std::io::sink()));
        let fetch: Arc<dyn Fetch> = Arc::new(UreqFetch::new());
        let telemetry = Telemetry::start(false, "svc-test", "", "test", fetch, log.clone());
        let stop = Arc::new(AtomicBool::new(true));

        let started = Clock::now();
        serve(&server, &app, &log, &telemetry, &stop);
        let elapsed = started.elapsed();
        assert!(
            elapsed < Duration::from_secs(1),
            "watcher should wake immediately via condvar, took {elapsed:?}"
        );
    }
}
