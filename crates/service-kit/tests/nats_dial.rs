//! #10085: a host may resolve to several addresses, and the server may listen on only one of them (`localhost` gives
//! `::1` first on a dual-stack machine while NATS listens on IPv4 only). The dial tries each address in turn.
#![allow(
    clippy::unwrap_used,
    clippy::panic,
    reason = "a test: a failure is the point"
)]

use std::net::TcpListener;
use std::time::Duration;

use service_kit::nats::connect_any;

#[test]
fn the_dial_tries_each_resolved_address_until_one_listens() {
    let closed = TcpListener::bind("127.0.0.1:0")
        .and_then(|l| l.local_addr())
        .unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let open = listener.local_addr().unwrap();
    let stream = connect_any("localhost", [closed, open], Duration::from_secs(2))
        .unwrap_or_else(|e| panic!("{e}"));
    assert_eq!(stream.peer_addr().ok(), Some(open));
}

#[test]
fn a_host_whose_every_address_refuses_or_none_resolves_says_why() {
    let closed = TcpListener::bind("127.0.0.1:0")
        .and_then(|l| l.local_addr())
        .unwrap();
    let refused = connect_any("localhost", [closed], Duration::from_secs(2)).err();
    assert!(
        refused.is_some_and(|e| e.to_string().starts_with("nats: connect: ")),
        "the last refusal is named"
    );
    let none = connect_any("nowhere", [], Duration::from_secs(2)).err();
    assert_eq!(
        none.map(|e| e.to_string()).as_deref(),
        Some("nats: nowhere does not resolve")
    );
}
