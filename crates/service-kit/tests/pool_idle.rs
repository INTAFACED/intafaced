#![allow(clippy::unwrap_used, reason = "a test: a failure is the point")]

use std::io::{Read as _, Write as _};
use std::net::{TcpListener, TcpStream};
use std::time::Duration;

use service_kit::http::{Fetch as _, HttpRequest, HttpResponse, POOL_IDLE, UreqFetch};

fn read_head(stream: &mut TcpStream) -> bool {
    let mut head = Vec::new();
    let mut byte = [0u8; 1];
    while !head.ends_with(b"\r\n\r\n") {
        match stream.read(&mut byte) {
            Ok(1) => head.push(byte[0]),
            _ => return false,
        }
    }
    true
}

fn serve_once_per_connection(listener: TcpListener) {
    for stream in listener.incoming() {
        let mut stream = stream.unwrap();
        std::thread::spawn(move || {
            if read_head(&mut stream) {
                stream
                    .write_all(
                        b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: keep-alive\r\n\r\nok",
                    )
                    .unwrap();
            }
            let _ = read_head(&mut stream);
        });
    }
}

#[test]
fn a_connection_idle_past_pool_idle_is_not_reused() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    std::thread::spawn(move || serve_once_per_connection(listener));
    let fetch = UreqFetch::new();
    let get = || {
        fetch.fetch(&HttpRequest {
            method: "GET".to_owned(),
            url: format!("http://{addr}/internal/self-freeze/x"),
            headers: Vec::new(),
            body: None,
            timeout_ms: Some(3_000),
            refuse_redirect: false,
        })
    };
    let ok = Ok(HttpResponse {
        status: 200,
        body: "ok".to_owned(),
    });
    assert_eq!(get(), ok);
    std::thread::sleep(POOL_IDLE + Duration::from_millis(200));
    assert_eq!(get(), ok, "the second call went out on the idle connection");
}

#[test]
fn pool_idle_is_under_nodes_default_keep_alive() {
    assert!(POOL_IDLE < Duration::from_secs(5));
}
