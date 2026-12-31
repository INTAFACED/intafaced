#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "a test: a failure is the point"
)]

use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use postgres::{Client, NoTls};
use service_kit::json::Json;
use service_kit::outbox::{Bus, Outbox, Relayed, ddl};
use service_kit::pg::Pool;

fn url() -> Option<String> {
    let url = std::env::var("TEST_DATABASE_URL")
        .ok()
        .map(|v| v.trim().to_owned())
        .filter(|v| !v.is_empty());
    let required = std::env::var("REQUIRE_POSTGRES").is_ok_and(|v| v == "1");
    assert!(url.is_some() || !required, "TEST_DATABASE_URL is required");
    url
}

fn outbox() -> Option<(Outbox, Pool, Client)> {
    let url = url()?;
    let mut admin = Client::connect(&url, NoTls).unwrap();
    let db: String = admin
        .query_one("SELECT current_database()", &[])
        .unwrap()
        .get(0);
    assert!(db.ends_with("_test"), "refusing to write to database {db}");
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.subsec_nanos());
    let schema: &'static str =
        Box::leak(format!("kit_outbox_{}_{nanos:x}", std::process::id()).into_boxed_str());
    admin
        .batch_execute(&format!("CREATE SCHEMA {schema}; {}", ddl(schema)))
        .unwrap();
    Some((Outbox::new(schema), Pool::new(&url, 4), admin))
}

fn envelope(key: &str) -> Json {
    Json::obj([
        ("id", Json::str("00000000-0000-4000-8000-000000000001")),
        ("subject", Json::str("intafaced.test.thing.done")),
        ("version", Json::int(1)),
        ("idempotencyKey", Json::str(key)),
        ("payload", Json::obj([("amount", Json::str("1.5"))])),
    ])
}

#[derive(Default)]
struct FakeBus {
    down: AtomicBool,
    sent: Mutex<Vec<(String, String, String)>>,
}

impl Bus for FakeBus {
    fn publish(&self, subject: &str, msg_id: &str, envelope: &Json) -> Result<(), String> {
        if self.down.load(Ordering::SeqCst) {
            return Err("TEST bus down".to_owned());
        }
        self.sent
            .lock()
            .unwrap()
            .push((subject.to_owned(), msg_id.to_owned(), envelope.compact()));
        Ok(())
    }
}

fn row(c: &mut Client, o: &Outbox, key: &str) -> (i32, Option<String>, bool, bool) {
    let r = c
        .query_one(
            &format!(
                "SELECT attempts, last_error, published_at IS NOT NULL, next_attempt_at > now()
                   FROM \"{}\".event_outbox WHERE idempotency_key = $1::text",
                o.schema()
            ),
            &[&key],
        )
        .unwrap();
    (r.get(0), r.get(1), r.get(2), r.get(3))
}

fn unique(tag: &str) -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    format!("test.{tag}:{nanos}")
}

#[test]
fn an_event_leaves_only_with_the_commit_that_wrote_it_and_once() {
    let Some((o, pool, mut admin)) = outbox() else {
        return;
    };
    let bus = FakeBus::default();
    let kept = unique("kept");
    let rolled = unique("rolled");

    let mut tx = admin.transaction().unwrap();
    assert!(o.write(&mut tx, &envelope(&rolled)).unwrap());
    tx.rollback().unwrap();
    let mut tx = admin.transaction().unwrap();
    assert!(o.write(&mut tx, &envelope(&kept)).unwrap());
    assert!(!o.write(&mut tx, &envelope(&kept)).unwrap());
    tx.commit().unwrap();

    assert_eq!(
        o.relay(&pool, &bus, 10).unwrap(),
        Relayed {
            published: 1,
            failed: 0
        }
    );
    assert_eq!(o.relay(&pool, &bus, 10).unwrap(), Relayed::default());
    let sent = bus.sent.lock().unwrap().clone();
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].0, "intafaced.test.thing.done");
    assert_eq!(sent[0].1, kept);
    assert_eq!(sent[0].2, envelope(&kept).compact());
    assert_eq!(row(&mut admin, &o, &kept), (1, None, true, false));
    assert!(o.send(&pool, &bus, &kept).unwrap());
    assert_eq!(bus.sent.lock().unwrap().len(), 1);
    assert!(!o.send(&pool, &bus, &unique("never")).unwrap());
}

#[test]
fn a_refused_event_keeps_its_error_waits_its_backoff_and_send_sends_it_now() {
    let Some((o, pool, mut admin)) = outbox() else {
        return;
    };
    let bus = FakeBus::default();
    let key = unique("refused");
    let mut tx = admin.transaction().unwrap();
    o.write(&mut tx, &envelope(&key)).unwrap();
    tx.commit().unwrap();

    bus.down.store(true, Ordering::SeqCst);
    assert_eq!(
        o.relay(&pool, &bus, 10).unwrap(),
        Relayed {
            published: 0,
            failed: 1
        }
    );
    assert_eq!(
        row(&mut admin, &o, &key),
        (1, Some("TEST bus down".to_owned()), false, true)
    );
    bus.down.store(false, Ordering::SeqCst);
    assert_eq!(o.relay(&pool, &bus, 10).unwrap(), Relayed::default());
    assert!(o.send(&pool, &bus, &key).unwrap());
    assert_eq!(row(&mut admin, &o, &key), (2, None, true, true));
    assert_eq!(bus.sent.lock().unwrap().len(), 1);
}

#[test]
fn two_relays_at_once_send_each_row_once() {
    let Some((o, pool, mut admin)) = outbox() else {
        return;
    };
    let bus = FakeBus::default();
    let mut tx = admin.transaction().unwrap();
    let keys: Vec<String> = (0..40).map(|i| unique(&format!("race{i}"))).collect();
    for k in &keys {
        o.write(&mut tx, &envelope(k)).unwrap();
    }
    tx.commit().unwrap();
    let total = std::thread::scope(|s| {
        let a = s.spawn(|| o.relay(&pool, &bus, 100).unwrap().published);
        let b = s.spawn(|| o.relay(&pool, &bus, 100).unwrap().published);
        a.join().unwrap() + b.join().unwrap()
    });
    assert_eq!(total, 40);
    let mut sent: Vec<String> = bus
        .sent
        .lock()
        .unwrap()
        .iter()
        .map(|s| s.1.clone())
        .collect();
    sent.sort();
    let mut want = keys.clone();
    want.sort();
    assert_eq!(sent, want);
}

/// Catches: a service that stops for everybody, because each of its threads holds a connection and waits for a second one.
#[test]
fn whoever_holds_a_connection_never_waits_for_another() {
    let Some(url) = url() else { return };
    let pool: &'static Pool = Box::leak(Box::new(Pool::new(&url, 2)));
    let both: &'static std::sync::Barrier = Box::leak(Box::new(std::sync::Barrier::new(2)));
    let (done, all) = std::sync::mpsc::channel();
    for _ in 0..2 {
        let done = done.clone();
        std::thread::spawn(move || {
            let one = pool.get().unwrap();
            assert!(pool.held_here());
            both.wait();
            let mut two = pool.get().unwrap();
            two.client().unwrap().query_one("SELECT 1", &[]).unwrap();
            // Both are out at once here, and somebody new has to wait for one of them.
            both.wait();
            drop(two);
            assert!(pool.held_here());
            drop(one);
            assert!(!pool.held_here());
            done.send(()).unwrap();
        });
    }
    for _ in 0..2 {
        all.recv_timeout(std::time::Duration::from_secs(20))
            .expect("both go on");
    }
    // Afterwards there are no more than it may have, and it serves whoever comes.
    let ours = pool.get().unwrap();
    let other = std::thread::spawn(|| drop(pool.get().unwrap()));
    other.join().unwrap();
    let (done, third) = std::sync::mpsc::channel();
    let second = std::thread::spawn(move || {
        let kept = pool.get().unwrap();
        done.send(()).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(300));
        drop(kept);
    });
    third.recv().unwrap();
    let began = std::time::Instant::now();
    std::thread::spawn(|| drop(pool.get().unwrap()))
        .join()
        .unwrap();
    assert!(began.elapsed() >= std::time::Duration::from_millis(200));
    second.join().unwrap();
    drop(ours);
}
