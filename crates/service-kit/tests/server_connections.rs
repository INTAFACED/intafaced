#![allow(
    clippy::unwrap_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use std::io::{Read as _, Write as _};
use std::net::TcpStream;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use service_kit::http::{Fetch, UreqFetch};
use service_kit::server::{App, Door, Request, RequestIds, Response, serve};
use service_kit::telemetry::{Logger, Telemetry};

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

const AT_ONCE: usize = 100;
const ANSWER_WITHIN: Duration = Duration::from_secs(2);

#[test]
fn every_connection_opened_at_once_is_answered_while_the_others_stay_open() {
    for round in 0..5 {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let mut conns: Vec<TcpStream> = (0..AT_ONCE)
            .map(|_| TcpStream::connect(addr).unwrap())
            .collect();
        for conn in &mut conns {
            conn.write_all(b"GET /trpc/admin.courseRelease HTTP/1.1\r\nhost: svc-test\r\n\r\n")
                .unwrap();
        }
        let server = tiny_http::Server::from_listener(listener, None).unwrap();
        let app = App {
            wire: Plain(RequestIds::new()),
            service_name: "svc-test".to_owned(),
            ready_body: "{}".to_owned(),
        };
        let log = Logger::new("error", Box::new(std::io::sink()));
        let fetch: Arc<dyn Fetch> = Arc::new(UreqFetch::new());
        let telemetry = Telemetry::start(false, "svc-test", "", "test", fetch, log.clone());
        let stop = Arc::new(AtomicBool::new(false));

        std::thread::scope(|s| {
            s.spawn(|| serve(&server, &app, &log, &telemetry, &stop));

            let deadline = Instant::now() + ANSWER_WITHIN;
            let mut unanswered = Vec::new();
            for (i, conn) in conns.iter_mut().enumerate() {
                let left = deadline
                    .saturating_duration_since(Instant::now())
                    .max(Duration::from_millis(1));
                conn.set_read_timeout(Some(left)).unwrap();
                let mut head = [0u8; 12];
                if conn.read_exact(&mut head).is_err() || &head != b"HTTP/1.1 200" {
                    unanswered.push(i);
                }
            }
            stop.store(true, Ordering::SeqCst);
            drop(conns);
            assert!(
                unanswered.is_empty(),
                "round {round}: {} of {AT_ONCE} connections opened at once got no answer within {ANSWER_WITHIN:?} of the first while the others stayed open: {unanswered:?}",
                unanswered.len()
            );
        });
    }
}

fn with_echo(check: impl FnOnce(std::net::SocketAddr)) {
    struct Echo;
    impl Door for Echo {
        fn next_request_id(&self) -> String {
            "test".to_owned()
        }
        fn handle_as(&self, req: &Request<'_>, _: &str) -> Response {
            Response {
                status: 200,
                body: req.body.to_owned(),
            }
        }
    }
    let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
    let addr = server.server_addr().to_ip().unwrap();
    let app = App {
        wire: Echo,
        service_name: "svc-test".to_owned(),
        ready_body: "{}".to_owned(),
    };
    let log = Logger::new("error", Box::new(std::io::sink()));
    let telemetry = Telemetry::start(
        false,
        "svc-test",
        "",
        "test",
        Arc::new(UreqFetch::new()),
        log.clone(),
    );
    let stop = Arc::new(AtomicBool::new(false));
    std::thread::scope(|scope| {
        scope.spawn(|| serve(&server, &app, &log, &telemetry, &stop));
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| check(addr)));
        stop.store(true, Ordering::SeqCst);
        if let Err(e) = result {
            std::panic::resume_unwind(e);
        }
    });
}

fn request(addr: std::net::SocketAddr, head: &str) -> TcpStream {
    let mut stream = TcpStream::connect(addr).unwrap();
    stream.set_read_timeout(Some(ANSWER_WITHIN)).unwrap();
    write!(
        stream,
        "{head}\r\nHost: svc-test\r\nConnection: close\r\n\r\n"
    )
    .unwrap();
    stream
}

fn reply(mut stream: TcpStream) -> String {
    let mut text = String::new();
    stream.read_to_string(&mut text).unwrap();
    text
}

#[test]
fn complete_requests_are_answered_while_uploads_are_still_in_progress() {
    with_echo(|addr| {
        let receiving: Vec<_> = (0..service_kit::server::WORKERS)
            .map(|_| request(addr, "POST /echo HTTP/1.1\r\nContent-Length: 2048"))
            .collect();
        let mut slow = request(addr, "POST /echo HTTP/1.1\r\nContent-Length: 6");
        slow.write_all(b"ab").unwrap();
        std::thread::sleep(Duration::from_millis(150));
        let health = reply(request(addr, "GET /health HTTP/1.1"));
        assert!(health.starts_with("HTTP/1.1 200") && health.contains("svc-test"));
        let mut ordinary = request(addr, "POST /echo HTTP/1.1\r\nContent-Length: 2");
        ordinary.write_all(b"{}").unwrap();
        assert!(reply(ordinary).ends_with("{}"));

        // Longer in total than one idle period, but progress all the way.
        std::thread::sleep(Duration::from_secs(3));
        slow.write_all(b"cd").unwrap();
        std::thread::sleep(Duration::from_secs(3));
        slow.write_all(b"ef").unwrap();
        assert!(reply(slow).ends_with("abcdef"));
        for stream in receiving {
            let text = reply(stream);
            assert!(text.is_empty() || text.starts_with("HTTP/1.1 408"));
        }
    });
}

#[test]
fn only_complete_bodies_within_the_limit_reach_the_door() {
    with_echo(|addr| {
        let too_big = request(addr, "POST /echo HTTP/1.1\r\nContent-Length: 1048577");
        assert!(reply(too_big).starts_with("HTTP/1.1 413"));
        let mut partial = request(addr, "POST /echo HTTP/1.1\r\nContent-Length: 2048");
        partial.write_all(b"{}").unwrap();
        partial.shutdown(std::net::Shutdown::Write).unwrap();
        assert!(reply(partial).starts_with("HTTP/1.1 400"));
        let mut chunks = request(addr, "POST /echo HTTP/1.1\r\nTransfer-Encoding: chunked");
        chunks.write_all(b"2\r\n{}\r\n0\r\n\r\n").unwrap();
        assert!(reply(chunks).ends_with("{}"));
    });
}
