//! The day in which an owner can stop a larger bill runs from when they could hear of it, and only svc-notify says when that was.
use super::*;
use svc_bank::transfers::ports::OwnerHears;

#[derive(Default)]
struct Said {
    /// Since when they could hear of it. `Err`: nobody answers.
    since: Option<Result<Option<i64>, String>>,
    gone: bool,
    asked: Vec<String>,
    between: Vec<(i64, i64)>,
}
#[derive(Clone, Default)]
pub(super) struct Notify(Arc<Mutex<Said>>);
impl Notify {
    pub(super) fn says(&self, since: Result<Option<&str>, &str>) {
        self.0.lock().unwrap().since = Some(
            since
                .map(|iso| iso.map(|iso| at(iso).0))
                .map_err(str::to_owned),
        );
    }
    fn a_way_went(&self, gone: bool) {
        self.0.lock().unwrap().gone = gone;
    }
    fn asked(&self) -> Vec<String> {
        std::mem::take(&mut self.0.lock().unwrap().asked)
    }
}
impl OwnerHears for Notify {
    fn since(&self, user: &str, notice: &str) -> Result<Option<i64>, String> {
        let mut said = self.0.lock().unwrap();
        said.asked.push(format!("{user}:{notice}"));
        said.since.clone().expect("nobody should have asked yet")
    }
    fn gone(&self, user: &str, from: i64, to: i64) -> Result<bool, String> {
        let mut said = self.0.lock().unwrap();
        assert!(said.asked.iter().all(|one| one.starts_with(user)));
        said.between.push((from, to));
        Ok(said.gone)
    }
}

/// A rent of $1,200 to somebody new, set up at noon and due at midnight. It can leave at noon of the next day.
fn larger(db: &TestDb) -> (Bank, Notify) {
    TOLD.take();
    set_now("2026-11-19T12:00:00Z");
    let notify = Notify::default();
    let b = bill_bank(db);
    let b = Bank {
        door: b.door.with_transfers(svc_bank::transfers::Wiring {
            recipients: Box::new(BillAccount(RecipientStatus::Active)),
            kyc_gates: Some(Box::new(BillGate(KycCapabilityState::Active))),
            bus: Box::new(Tells),
            lock: Box::new(Open),
            extras: Box::new(svc_bank::transfers::ports::MemoryIdentity::default()),
            hears: Some(Box::new(notify.clone())),
            ..svc_bank::transfers::Wiring::none()
        }),
        ..b
    };
    bill_funds(&b, "5000");
    call(
        &b,
        ADA,
        "payYourself.bill",
        &RENT.replace("\"50\"", "\"1200\""),
    )
    .ok();
    assert_eq!(told(), ["2026-11-20T12:00:00.000Z"]);
    (b, notify)
}
fn words(j: &Json) -> String {
    match j {
        Json::String(s) => s.clone(),
        other => panic!("{other:?}"),
    }
}
/// When each notice since the last look said that the bill leaves.
fn told() -> Vec<String> {
    TOLD.take()
        .iter()
        .map(|n| words(&field(n, "leavesAt")))
        .collect()
}
/// The notice as svc-notify keeps it, and whose it is.
fn key(set_up: &str) -> String {
    format!("{ADA}:11000000-0000-4000-8000-000000000000:{set_up}")
}
fn stage_at(b: &Bank, iso: &str) -> String {
    set_now(iso);
    tick_bills(b);
    words(&field(&rent(b), "stage"))
}
fn leaves(b: &Bank) -> String {
    let ms = field(&field(&rent(b), "wait"), "fromMs");
    Instant(words(&ms).parse().unwrap()).iso()
}

#[test]
fn a_bill_its_owner_heard_of_at_once_leaves_when_the_notice_said() {
    let Some(db) = db() else { return };
    let (b, notify) = larger(&db);
    assert_eq!(stage_at(&b, "2026-11-20T11:59:59Z"), "reserved");
    assert!(notify.asked().is_empty());
    notify.says(Ok(Some("2026-11-19T12:00:02Z")));
    assert_eq!(stage_at(&b, "2026-11-20T12:00:00Z"), "paid");
    assert_eq!(notify.asked(), [key("2026-11-19T12:00:00.000Z")]);
    // A device that goes up to an hour after the notice counts, as does one from the day before.
    assert_eq!(
        notify.0.lock().unwrap().between,
        [(at("2026-11-18T12:00:00Z").0, at("2026-11-19T13:00:02Z").0)]
    );
    assert!(told().is_empty());
}

// Catches: a bill that leaves, or runs out, while nobody can say whether its owner ever heard of it.
#[test]
fn while_nobody_can_say_the_bill_waits_and_then_its_day_runs_from_when_it_was_heard() {
    let Some(db) = db() else { return };
    let (b, notify) = larger(&db);
    notify.says(Err("svc-notify did not answer"));
    for iso in [
        "2026-11-20T12:00:00Z",
        "2026-11-21T12:00:00Z",
        "2026-11-23T09:00:00Z",
    ] {
        set_now(iso);
        let _ = b.door.automations_deps(clock(), pay_yourself::bills::run);
        assert_eq!(field(&rent(&b), "stage"), Json::str("reserved"), "{iso}");
    }
    assert!(told().is_empty());
    notify.says(Ok(Some("2026-11-23T10:00:00Z")));
    assert_eq!(stage_at(&b, "2026-11-23T10:00:05Z"), "reserved");
    assert_eq!(told(), ["2026-11-24T10:00:00.000Z"]);
    assert_eq!(leaves(&b), "2026-11-24T10:00:00.000Z");
    assert_eq!(stage_at(&b, "2026-11-24T09:59:59Z"), "reserved");
    assert_eq!(stage_at(&b, "2026-11-24T10:00:00Z"), "paid");
    assert!(told().is_empty());
}

#[test]
fn a_notice_that_reached_nobody_gives_the_bill_a_new_day_and_a_new_notice() {
    let Some(db) = db() else { return };
    let (b, notify) = larger(&db);
    notify.says(Ok(None));
    assert_eq!(stage_at(&b, "2026-11-20T12:00:00Z"), "reserved");
    assert_eq!(told(), ["2026-11-21T12:00:00.000Z"]);
    notify.asked();
    assert_eq!(stage_at(&b, "2026-11-21T11:59:59Z"), "reserved");
    notify.says(Ok(Some("2026-11-20T12:00:01Z")));
    assert_eq!(stage_at(&b, "2026-11-21T12:00:00Z"), "paid");
    assert_eq!(notify.asked(), [key("2026-11-20T12:00:00.000Z")]);
}

// Catches: a bill that leaves after one day although what would have rung had just been taken off the account, and one that never leaves.
#[test]
fn a_way_that_went_just_before_gives_the_bill_a_second_day_once() {
    let Some(db) = db() else { return };
    let (b, notify) = larger(&db);
    notify.says(Ok(Some("2026-11-19T12:00:02Z")));
    notify.a_way_went(true);
    assert_eq!(stage_at(&b, "2026-11-20T12:00:00Z"), "reserved");
    assert_eq!(told(), ["2026-11-21T12:00:00.000Z"]);
    assert_eq!(leaves(&b), "2026-11-21T12:00:00.000Z");
    notify.says(Ok(Some("2026-11-20T12:00:02Z")));
    assert_eq!(stage_at(&b, "2026-11-21T11:59:59Z"), "reserved");
    assert_eq!(stage_at(&b, "2026-11-21T12:00:00Z"), "paid");
    assert!(told().is_empty());
}

#[test]
fn a_bill_stopped_on_its_second_day_stays_stopped_and_its_money_is_back() {
    let Some(db) = db() else { return };
    let (b, notify) = larger(&db);
    notify.says(Ok(Some("2026-11-19T12:00:02Z")));
    notify.a_way_went(true);
    assert_eq!(stage_at(&b, "2026-11-20T12:00:00Z"), "reserved");
    call(
        &b,
        ADA,
        "payYourself.bill",
        &RENT
            .replace("\"50\"", "\"1200\"")
            .replace("reserve", "cancel"),
    )
    .ok();
    assert_eq!(stage_at(&b, "2026-11-22T12:00:00Z"), "cancelled");
    assert_eq!(partner_usdc(&b, ADA), Some(amt("5000")));
}

// Catches: a rent that runs out unpaid because svc-notify was away when its day ended, although its owner had heard of it at once.
#[test]
fn a_bill_its_owner_heard_of_at_once_is_paid_when_the_answer_comes_late() {
    let Some(db) = db() else { return };
    let (b, notify) = larger(&db);
    notify.says(Err("svc-notify did not answer"));
    for iso in ["2026-11-20T12:00:00Z", "2026-11-21T09:00:00Z"] {
        set_now(iso);
        let _ = b.door.automations_deps(clock(), pay_yourself::bills::run);
        assert_eq!(field(&rent(&b), "stage"), Json::str("reserved"), "{iso}");
    }
    notify.says(Ok(Some("2026-11-19T12:00:02Z")));
    assert_eq!(stage_at(&b, "2026-11-21T09:01:00Z"), "paid");
    assert_eq!(partner_usdc(&b, ADA), Some(amt("3800")));
}

// Catches: a bill told of while two versions ran side by side, which nobody would ever ask about.
#[test]
fn a_bill_told_of_by_the_version_before_goes_as_it_was_told() {
    let Some(db) = db() else { return };
    let (b, notify) = larger(&db);
    db.client()
        .execute(
            "UPDATE bank.dated_bills SET notice=NULL,wait_from=NULL,heard_at=NULL,second=false,sure=false",
            &[],
        )
        .unwrap();
    assert_eq!(stage_at(&b, "2026-11-20T11:59:59Z"), "reserved");
    assert_eq!(stage_at(&b, "2026-11-20T12:00:00Z"), "paid");
    assert!(notify.asked().is_empty());
}
