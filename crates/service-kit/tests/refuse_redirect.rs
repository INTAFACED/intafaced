#![allow(clippy::unwrap_used, reason = "a test: a failure is the point")]

use std::time::Duration;

use service_kit::http::{
    FETCH_FAILED, Fetch as _, FetchError, HttpRequest, HttpResponse, UreqFetch,
};

fn answer_once(status: u16) -> Result<HttpResponse, FetchError> {
    let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
    let addr = server.server_addr().to_ip().unwrap();
    let responder = std::thread::spawn(move || {
        let request = server
            .recv_timeout(Duration::from_secs(5))
            .unwrap()
            .unwrap();
        let location = tiny_http::Header::from_bytes("Location", "/elsewhere").unwrap();
        request
            .respond(tiny_http::Response::empty(status).with_header(location))
            .unwrap();
    });
    let result = UreqFetch::new().fetch(&HttpRequest {
        method: "GET".to_owned(),
        url: format!("http://{addr}/"),
        headers: Vec::new(),
        body: None,
        timeout_ms: Some(3_000),
        refuse_redirect: true,
    });
    responder.join().unwrap();
    result
}

#[test]
fn every_redirect_status_is_a_fetch_failure() {
    for status in [301, 302, 303, 307, 308] {
        assert_eq!(
            answer_once(status),
            Err(FetchError {
                message: FETCH_FAILED.to_owned()
            }),
            "status {status}"
        );
    }
}

#[test]
fn a_3xx_that_is_not_a_redirect_stays_a_response() {
    for status in [300, 304] {
        assert_eq!(
            answer_once(status),
            Ok(HttpResponse {
                status,
                body: String::new()
            }),
            "status {status}"
        );
    }
}
