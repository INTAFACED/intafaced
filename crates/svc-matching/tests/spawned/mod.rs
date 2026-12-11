//! The port a spawned `svc-matching` binary listens on. Each test starts it with `HTTP_PORT=0`, so the system hands it
//! a free port at bind and no other test can take that port first; a port picked beforehand and then let go could be
//! taken in between, and the binary would exit "Address already in use" (intafaced#11329).

#![allow(
    dead_code,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "a test helper: a failure is the point"
)]

use std::io::{BufRead, BufReader, Read};
use std::process::Child;
use std::sync::mpsc;
use std::time::Duration;

use service_kit::json::{self, Json};

/// Reads the binary's start-up line (`LOG_LEVEL` at `info` or lower, stdout piped) for the port it bound, and drains
/// the rest of its stdout so it never blocks on a full pipe. Panics with its exit and stderr if it ends before listening.
pub fn bound_port(child: &mut Child) -> u16 {
    let out = child.stdout.take().expect("the binary's stdout is piped");
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        for line in BufReader::new(out).lines().map_while(Result::ok) {
            let parsed = json::parse(&line).ok();
            if let Some(Json::Number(port)) = parsed.as_ref().and_then(|v| v.get("port")) {
                let _ = tx.send(*port);
            }
        }
    });
    if let Ok(port) = rx.recv_timeout(Duration::from_secs(20)) {
        assert!(
            port.fract() == 0.0 && port > 0.0 && port < 65536.0,
            "the binary logged port {port}"
        );
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "checked a whole number in 1..65536 just above"
        )]
        return port as u16;
    }
    let _ = child.kill();
    let status = child.wait().unwrap();
    let mut err = String::new();
    if let Some(mut stderr) = child.stderr.take() {
        let _ = stderr.read_to_string(&mut err);
    }
    panic!("the binary exited {status} before it listened: {err}");
}
