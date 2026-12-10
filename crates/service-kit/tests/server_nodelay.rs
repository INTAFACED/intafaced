//! An answer past the server's 1 KiB write buffer comes back at once over keep-alive (project-state#4572).
//!
//! tiny_http writes an answer's head, then its body. Without `TCP_NODELAY` a body past its 1 KiB buffer went out as a
//! second small write, which Nagle held until the client's delayed ACK, about 40 ms later, so every larger answer took
//! 40 ms more (svc-dex's `order.createTrigger`: p50 43 ms against the TypeScript's 8 ms). Here a 4 KiB answer is asked
//! for twenty times on one connection; the median must stay far below that wait.
#![allow(
    clippy::unwrap_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use std::io::{BufRead as _, BufReader, Read as _, Write as _};
use std::net::TcpStream;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use service_kit::http::{Fetch, UreqFetch};
use service_kit::server::{App, Door, Request, RequestIds, Response, serve};
use service_kit::telemetry::{Logger, Telemetry};

struct Large(RequestIds);

impl Door for Large {
    fn next_request_id(&self) -> String {
        self.0.next()
    }
    fn handle_as(&self, _req: &Request<'_>, _request_id: &str) -> Response {
        Response {
            status: 200,
            body: format!("{{\"pad\":\"{}\"}}", "x".repeat(4096)),
        }
    }
}

/// Well under the 40 ms a delayed ACK costs, well over a loopback round trip on a busy machine.
const MEDIAN_UNDER: Duration = Duration::from_millis(15);

#[test]
fn a_large_answer_is_not_held_for_the_clients_delayed_ack() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let server = tiny_http::Server::from_listener(listener, None).unwrap();
    let app = App {
        wire: Large(RequestIds::new()),
        service_name: "svc-test".to_owned(),
        ready_body: "{}".to_owned(),
    };
    let log = Logger::new("error", Box::new(std::io::sink()));
    let fetch: Arc<dyn Fetch> = Arc::new(UreqFetch::new());
    let telemetry = Telemetry::start(false, "svc-test", "", "test", fetch, log.clone());
    let stop = Arc::new(AtomicBool::new(false));
    std::thread::scope(|s| {
        s.spawn(|| serve(&server, &app, &log, &telemetry, &stop));
        let conn = TcpStream::connect(addr).unwrap();
        conn.set_nodelay(true).unwrap();
        conn.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let mut w = conn.try_clone().unwrap();
        let mut r = BufReader::new(conn);
        let mut took = Vec::new();
        for _ in 0..20 {
            let t0 = Instant::now();
            w.write_all(b"POST /trpc/x HTTP/1.1\r\nhost: svc-test\r\ncontent-length: 2\r\n\r\n{}")
                .unwrap();
            let mut len = 0usize;
            let mut line = String::new();
            loop {
                line.clear();
                r.read_line(&mut line).unwrap();
                let l = line.trim_end();
                if l.is_empty() {
                    break;
                }
                if let Some(v) = l.to_ascii_lowercase().strip_prefix("content-length:") {
                    len = v.trim().parse().unwrap();
                }
            }
            let mut body = vec![0u8; len];
            r.read_exact(&mut body).unwrap();
            took.push(t0.elapsed());
        }
        stop.store(true, Ordering::SeqCst);
        took.sort_unstable();
        let median = took[took.len() / 2];
        assert!(
            median < MEDIAN_UNDER,
            "a 4 KiB answer took {median:?} at the median (all: {took:?})"
        );
    });
}
