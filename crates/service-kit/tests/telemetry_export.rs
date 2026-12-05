//! `service_kit::telemetry`'s span exporter sends on `startTelemetry`'s fixed schedule (every 5 s) while requests keep
//! arriving, not only once 512 spans pile up (#10086).

use service_kit::http::{Fetch, FetchError, HttpRequest, HttpResponse};
use service_kit::telemetry::{Logger, Started, Telemetry};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, mpsc};
use std::time::Duration;

struct Exported(mpsc::SyncSender<()>);

impl Fetch for Exported {
    fn fetch(&self, _: &HttpRequest) -> Result<HttpResponse, FetchError> {
        let _ = self.0.try_send(());
        Ok(HttpResponse {
            status: 200,
            body: String::new(),
        })
    }
}

#[test]
fn exports_on_schedule_while_requests_keep_arriving() {
    let (tx, rx) = mpsc::sync_channel(1);
    let log = Logger::new("error", Box::new(std::io::sink()));
    let telemetry = Telemetry::start(
        true,
        "svc-test",
        "http://collector:4318",
        "test",
        Arc::new(Exported(tx)),
        log,
    );
    let stop = AtomicBool::new(false);
    telemetry.record(Started::begin(None).end("GET", "/health", 200));
    let exported = std::thread::scope(|scope| {
        scope.spawn(|| {
            while !stop.load(Ordering::Relaxed) {
                telemetry.record(Started::begin(None).end("GET", "/health", 200));
                std::thread::sleep(Duration::from_millis(100));
            }
        });
        let exported = rx.recv_timeout(Duration::from_secs(6));
        stop.store(true, Ordering::Relaxed);
        exported
    });
    telemetry.shutdown();
    assert_eq!(exported, Ok(()));
}
