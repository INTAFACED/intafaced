#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::too_many_lines,
    reason = "integration test"
)]
use crate::card_ops_kit::{CUSTOMER, HOLDER, OTHER, Opts, amt, call, text, uuid, with_settings};
use service_kit::json::{self, Json};
use std::{
    collections::BTreeMap,
    io::{BufRead, BufReader, Write},
    net::SocketAddr,
    os::{
        fd::OwnedFd,
        unix::{fs::OpenOptionsExt, net::UnixStream},
    },
    path::{Path, PathBuf},
    process::{Child, Command},
    time::Duration,
};
use svc_bank::transfers::{Wiring, ports::MemoryIdentity};
/// The bank that people are paid through, played by its stand-in, with everything it keeps in one folder.
pub struct PretendBank {
    server: Child,
    dir: PathBuf,
    addr: SocketAddr,
}
impl PretendBank {
    pub fn start() -> PretendBank {
        Self::runs("bank.mjs", "")
    }
    /// A partner connection in its place, with a stand-in of such a partner behind it.
    pub fn connected(format: &str) -> PretendBank {
        Self::runs("connect/start.mjs", format)
    }
    fn runs(program: &str, format: &str) -> PretendBank {
        // The child owns its port from the first bind. Only it can announce readiness.
        let addr = SocketAddr::from(([127, 0, 0, 1], 0));
        let (ready, report) = UnixStream::pair().unwrap();
        // A busy runner can hold every process for longer than 5 seconds (#22835). A bank that dies
        // closes its end, so that is still seen at once; only one that hangs takes this long.
        ready
            .set_read_timeout(Some(Duration::from_secs(60)))
            .unwrap();
        let dir = std::env::temp_dir().join(uuid());
        std::fs::create_dir(&dir).unwrap();
        let mut key = [0u8; 32];
        getrandom::fill(&mut key).unwrap();
        keep(&dir, "signing", &key);
        let server = Command::new("node")
            .stdout(OwnedFd::from(report))
            .env_clear()
            .env("PATH", std::env::var_os("PATH").unwrap())
            .envs(settings(&dir, addr))
            .env("APP_ENV", "test")
            .env("TEST_BANK_FILE", dir.join("book.sqlite"))
            .env("PARTNER_FORMAT", format)
            .arg(
                Path::new(env!("CARGO_MANIFEST_DIR"))
                    .join("../../packages/pretend-rails/src")
                    .join(program),
            )
            .spawn()
            .unwrap();
        let mut bank = PretendBank { server, dir, addr };
        let port = BufReader::new(ready)
            .lines()
            .next()
            .expect("test bank exited before listening")
            .expect("test bank did not report its port")
            .parse::<u16>()
            .expect("invalid test bank port");
        assert_ne!(port, 0);
        bank.addr.set_port(port);
        bank
    }
    pub fn settings(&self) -> BTreeMap<String, String> {
        settings(&self.dir, self.addr)
    }
    /// A file that only its owner reads, gone with the bank.
    pub fn keep(&self, name: &str, what: &[u8]) -> PathBuf {
        keep(&self.dir, name, what)
    }
    fn book(&self) -> PathBuf {
        self.dir.join("book.sqlite")
    }
    /// Calls up something that can go wrong at the partner: see `rehearsal.mjs`.
    pub fn rehearse(&self, what: &[&str]) {
        let done = Command::new("node")
            .arg(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../../packages/pretend-rails/src/rehearsal.mjs"
            ))
            .arg(self.book())
            .args(what)
            .status()
            .unwrap();
        assert!(done.success());
    }
    /// What only the stand-in behind a connection can do: see `connect/hands.mjs`.
    pub fn hand(&self, hand: &str, with: &[&str]) -> Json {
        let done = Command::new("node")
            .arg(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../../packages/pretend-rails/src/connect/hands.mjs"
            ))
            .arg(self.dir.join("book.sqlite.hands"))
            .arg(hand)
            .args(with)
            .output()
            .unwrap();
        assert!(done.status.success(), "{done:?}");
        json::parse(&String::from_utf8(done.stdout).unwrap()).unwrap()
    }
}
impl Drop for PretendBank {
    fn drop(&mut self) {
        let _ = self.server.kill();
        let _ = self.server.wait();
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}
fn keep(dir: &Path, name: &str, what: &[u8]) -> PathBuf {
    let path = dir.join(name);
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&path)
        .unwrap()
        .write_all(what)
        .unwrap();
    path
}
fn settings(dir: &Path, addr: SocketAddr) -> BTreeMap<String, String> {
    BTreeMap::from([
        ("BANK_TEST_PARTNER".to_string(), "test".to_owned()),
        ("RAIL_BANK".into(), "stand-in".into()),
        (
            "RAIL_BANK_SECRET_FILE".into(),
            dir.join("signing").display().to_string(),
        ),
        ("RAIL_BANK_URL".into(), format!("http://{addr}")),
        ("BANK_SHOP_RATE_SOURCE".into(), "fixed:18522".into()),
        ("BANK_SHOP_RATE_OLD_SECONDS".into(), "60".into()),
        ("BANK_SHOP_RATE_APART_BP".into(), "50".into()),
        ("BANK_SHOP_RATE_JUMP_BP".into(), "200".into()),
    ])
}
#[test]
fn a_verified_landlord_is_paid_once_and_a_late_return_credits_spending_once() {
    let bank = PretendBank::start();
    let file = bank.book();
    let Some(mut k) = with_settings(Opts::default(), bank.settings()) else {
        return;
    };
    k.door = k.door.with_transfers(Wiring {
        recipients: Box::<MemoryIdentity>::default(),
        lock: Box::<MemoryIdentity>::default(),
        extras: Box::<MemoryIdentity>::default(),
        bus: Box::new(k.bus.clone()),
        ..Wiring::none()
    });
    let payee = uuid();
    let save = |name: &str| {
        call(
            &k,
            HOLDER,
            CUSTOMER,
            "bankPay.save",
            &Json::obj([
                ("id", Json::str(&payee)),
                ("country", Json::str("GB")),
                ("name", Json::str(name)),
                ("account", Json::str("00000002")),
                ("bank", Json::str("00-00-00")),
            ]),
        )
        .ok()
    };
    assert_eq!(text(&save("Test Other"), "match"), "different");
    assert_eq!(text(&save("Test Return"), "id"), payee);
    let q = Json::obj([("payee", Json::str(&payee)), ("minor", Json::str("1001"))]);
    assert_ne!(call(&k, OTHER, CUSTOMER, "bankPay.quote", &q).0, 200);
    assert_eq!(
        text(
            &call(&k, HOLDER, CUSTOMER, "bankPay.quote", &q).ok(),
            "debit"
        ),
        "1252"
    );
    k.money().fund(HOLDER, None, "USDC", "40");
    let now = k.door.now().0;
    let submit_as = |source: &str, id: &str, first: i64, cost: &str, cadence: &str, times: &str| {
        call(
            &k,
            HOLDER,
            CUSTOMER,
            "bankPay.schedule",
            &Json::obj([
                ("id", Json::str(id)),
                ("payee", Json::str(&payee)),
                ("minor", Json::str("1001")),
                ("currency", Json::str("GBP")),
                ("fee", Json::str("0")),
                ("debit", Json::str(cost)),
                ("cadence", Json::str(cadence)),
                ("times", Json::str(times)),
                ("source", Json::str(source)),
                ("firstMs", Json::str(first.to_string())),
            ]),
        )
    };
    let submit = |id: &str, first: i64, cost: &str, cadence: &str, times: &str| {
        submit_as("new", id, first, cost, cadence, times)
    };
    let id = uuid();
    assert_ne!(submit(&id, now, "1000", "once", "1").0, 200);
    let receipt = submit(&id, now, "1252", "once", "1").ok();
    for delta in [1, 33_000, 60_000] {
        assert_eq!(
            submit(&uuid(), now + delta, "1252", "once", "1").code(),
            "bank.partner_move_conflict"
        );
    }
    assert_eq!(text(&receipt, "stage"), "accepted");
    assert_eq!(
        submit(&uuid(), now, "1252", "once", "1").code(),
        "bank.partner_move_conflict"
    );
    assert_eq!(
        text(&submit(&id, now, "1252", "once", "1").ok(), "id"),
        text(&receipt, "id")
    );
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "27.48");
    // The person's own list has it once, whichever table keeps it.
    let listed = || {
        let all = call(&k, HOLDER, CUSTOMER, "spending.list", &Json::Null).ok();
        let Some(Json::Array(rows)) = all.get("rows") else {
            panic!("no rows")
        };
        assert_eq!(rows.len(), 1);
        assert_eq!(text(&rows[0], "currency"), "GBP");
        assert_eq!(text(&rows[0], "minor"), "1001");
        ["id", "kind", "cents", "gone", "waits", "stage"].map(|key| text(&rows[0], key))
    };
    let line = format!("bill:{id}");
    assert_eq!(
        listed(),
        [line.as_str(), "bank", "1252", "1252", "0", "on_way"]
    );
    let advance=Command::new("node").arg("-e").arg("new (require('node:sqlite').DatabaseSync)(process.argv[1]).exec('UPDATE clock SET offset=345600000')").arg(&file).status().unwrap();
    assert!(advance.success());
    for _ in 0..2 {
        k.db.client()
            .execute("UPDATE bank.bank_orders SET retry_ms=0", &[])
            .unwrap();
        k.door.run_bank_orders().unwrap();
        assert_eq!(
            text(&submit(&id, now, "1252", "once", "1").ok(), "stage"),
            "returned"
        );
        assert_eq!(k.money().holds(HOLDER, None, "USDC"), "40");
        assert_eq!(
            listed(),
            [line.as_str(), "bank", "1252", "0", "0", "returned"]
        );
    }
    // One that the bank stops never leaves the list either.
    k.db.client()
        .execute("UPDATE bank.bank_orders SET stage='stopped'", &[])
        .unwrap();
    assert_eq!(
        listed(),
        [line.as_str(), "bank", "1252", "0", "0", "released"]
    );
    let plan = uuid();
    let rent = submit(&plan, now + 86400000, "1252", "monthly", "3").ok();
    assert_eq!(text(&rent, "stage"), "reserved");
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "27.48");
    assert_eq!(
        k.money()
            .holds(HOLDER, Some(&format!("bank-pay:{plan}")), "USDC"),
        "12.52"
    );
    assert_eq!(
        k.money()
            .holds(HOLDER, Some(&format!("bill:{plan}")), "USDC"),
        "0"
    );
    for user in [OTHER, HOLDER, HOLDER] {
        call(
            &k,
            user,
            CUSTOMER,
            "bankPay.cancel",
            &Json::obj([("id", Json::str(&plan))]),
        )
        .ok();
        assert_eq!(
            k.money().holds(HOLDER, None, "USDC"),
            if user == OTHER { "27.48" } else { "40" }
        );
    }
    let count: i64 =
        k.db.client()
            .query_one(
                "SELECT count(*) FROM bank.bank_orders WHERE stage='cancelled'",
                &[],
            )
            .unwrap()
            .get(0);
    assert_eq!(count, 3);
    // Payday has already reserved rent. The destination can change once, the
    // debit and due time cannot, and neither driver gets a second reserve.
    let rent_id = uuid();
    let due = now + 86400000;
    k.db.client().execute("INSERT INTO bank.dated_bills (id,user_id,label,amount,due_at,stage,retry_at) VALUES ($1::text::uuid,$2,'Rent',12.52,timestamptz 'epoch'+$3::bigint * interval '1 millisecond','reserved',now())",&[&rent_id,&HOLDER,&due]).unwrap();
    k.door.automations_deps(k.door.now(), |d| {
        use svc_bank::partner::{AccountRef, MoveRequest};
        let from = AccountRef::main(HOLDER, "USDC");
        let to = AccountRef {
            space_id: Some(format!("bill:{rent_id}")),
            ..from.clone()
        };
        let reserve = MoveRequest {
            key: format!("dated-bill:{rent_id}:reserve"),
            from,
            to,
            amount: service_kit::money::Amount::from_scaled(1252 * 10000000000000000),
            payees: None,
        };
        d.t.custody
            .bank_for(HOLDER)
            .unwrap()
            .move_(&reserve, d.now())
            .unwrap();
    });
    assert_ne!(
        submit_as("bill", &rent_id, due + 1, "1252", "once", "1").0,
        200
    );
    assert_ne!(submit_as("new", &rent_id, due, "1252", "once", "1").0, 200);
    for _ in 0..2 {
        assert_eq!(
            text(
                &submit_as("bill", &rent_id, due, "1252", "once", "1").ok(),
                "stage"
            ),
            "reserved"
        );
        assert_eq!(k.money().holds(HOLDER, None, "USDC"), "27.48");
    }
    call(
        &k,
        HOLDER,
        CUSTOMER,
        "bankPay.cancel",
        &Json::obj([("id", Json::str(&rent_id))]),
    )
    .ok();
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "40");

    let invoice_with_repeat = |plan: &str,
                               reference: &str,
                               previous: &str,
                               due_at: &str,
                               repeat: Option<&str>,
                               invoice_day: Option<&str>| {
        let mut draft = Json::obj([
            ("id", Json::str(plan)),
            ("payee", Json::str(&payee)),
            ("minor", Json::str("1001")),
            ("currency", Json::str("GBP")),
            ("fee", Json::str("0")),
            ("debit", Json::str("1252")),
            ("cadence", Json::str("once")),
            ("times", Json::str("1")),
            ("source", Json::str("new")),
            ("firstMs", Json::str(due_at)),
            ("reference", Json::str(reference)),
            ("previousInvoice", Json::str(previous)),
        ]);
        if let (Some(day), Json::Object(fields)) = (invoice_day, &mut draft) {
            fields.push(("invoiceDueDay".to_owned(), Json::str(day)));
        }
        if let (Some(id), Json::Object(fields)) = (repeat, &mut draft) {
            fields.push(("previousPayment".to_owned(), Json::str(id)));
        }
        call(&k, HOLDER, CUSTOMER, "bankPay.schedule", &draft)
    };
    let invoice = |plan: &str, reference: &str, previous: &str, due_at: i64| {
        invoice_with_repeat(plan, reference, previous, &due_at.to_string(), None, None)
    };
    let first_invoice = uuid();
    let received = invoice(&first_invoice, "C-42", "first", now + 86400000).ok();
    assert_eq!(text(&received, "reference"), "C-42");
    assert!(received.get("invoiceDueDay").is_none());
    assert_eq!(
        text(
            &invoice(&first_invoice, "C-42", "first", now + 86400000).ok(),
            "id"
        ),
        first_invoice
    );
    assert_ne!(
        invoice(&first_invoice, "C-43", "first", now + 86400000).0,
        200
    );
    assert_ne!(
        invoice(&uuid(), "C-42", &first_invoice, now + 86400000).0,
        200
    );
    assert_ne!(invoice(&uuid(), "C-43", "first", now + 86400000).0, 200);
    assert_eq!(
        invoice(&uuid(), "C-43", &first_invoice, now + 86400000 + 1).code(),
        "bank.partner_move_conflict"
    );
    let second_invoice = uuid();
    assert_eq!(
        text(
            &invoice_with_repeat(
                &second_invoice,
                "C-43",
                &first_invoice,
                &(now + 86400000).to_string(),
                Some(&first_invoice),
                None
            )
            .ok(),
            "reference"
        ),
        "C-43"
    );
    assert_eq!(
        invoice_with_repeat(
            &uuid(),
            "C-44",
            &second_invoice,
            &(now + 86400001).to_string(),
            Some(&first_invoice),
            None
        )
        .code(),
        "bank.partner_move_conflict"
    );
    for plan in [&first_invoice, &second_invoice] {
        call(
            &k,
            HOLDER,
            CUSTOMER,
            "bankPay.cancel",
            &Json::obj([("id", Json::str(plan))]),
        )
        .ok();
    }
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "40");

    // One immediate invoice goes through the real service and the test bank's independent book.
    let plan = uuid();
    let reviewed =
        |day: &str| invoice_with_repeat(&plan, "C-44", &second_invoice, "now", None, Some(day));
    assert_ne!(reviewed("2027-02-29").0, 200);
    let paid = || reviewed("2028-02-29").ok();
    let accepted = paid();
    assert_eq!(text(&accepted, "stage"), "accepted");
    let bank_time = text(&accepted, "dueMs").parse::<i64>().unwrap();
    assert!((now..=k.door.now().0).contains(&bank_time));
    assert_eq!(text(&paid(), "invoiceDueDay"), "2028-02-29");
    assert_eq!(text(&paid(), "dueMs"), bank_time.to_string());
    assert_ne!(reviewed("2028-03-01").0, 200);
    assert_ne!(invoice(&plan, "C-44", &second_invoice, now).0, 200);
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "27.48");
    for (advance, state) in [("31000", "arrived"), ("345600000", "returned")] {
        let clock=Command::new("node").arg("-e").arg("new (require('node:sqlite').DatabaseSync)(process.argv[1]).prepare('UPDATE clock SET offset=offset+?').run(Number(process.argv[2]))").arg(&file).arg(advance).status().unwrap();
        assert!(clock.success());
        k.db.client()
            .execute(
                "UPDATE bank.bank_orders SET retry_ms=0 WHERE plan=$1::text::uuid",
                &[&plan],
            )
            .unwrap();
        k.door.run_bank_orders().unwrap();
        let receipt = paid();
        assert_eq!(text(&receipt, "stage"), state);
        assert_eq!(text(&receipt, "reference"), "C-44");
        assert_eq!(text(&receipt, "invoiceDueDay"), "2028-02-29");
        let left = text(&receipt, "leftMs").parse::<i64>().unwrap();
        let arrived = text(&receipt, "arrivedMs").parse::<i64>().unwrap();
        assert_eq!(arrived - left, 20_000);
        assert_eq!(text(&receipt, "id"), plan);
    }
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "40");
    let open = |user: &str| call(&k, user, CUSTOMER, "bankPay.receive", &Json::Null).ok();
    let account = open(HOLDER);
    assert_eq!(open(HOLDER), account);
    assert_ne!(text(&open(OTHER), "account"), text(&account, "account"));
    let send = |kind: &str| {
        let next=Command::new("node").arg("--input-type=module").arg("-e").arg(r#"
          import {DatabaseSync} from 'node:sqlite';
          import {bankBook} from '../../packages/pretend-rails/src/bank-book.mjs';
          const [,file,kind,account,reference]=process.argv;
          const {incoming}=bankBook(new DatabaseSync(file),Date.now);
          const payment={kind,ref:'in-one',cents:'345',account,reference};
          if(!incoming(payment)||!incoming(payment))throw new Error('bank');
          if(kind==='deposit'&&!incoming({...payment,ref:'in-two',reference:''}))throw new Error('reference');
        "#).current_dir(env!("CARGO_MANIFEST_DIR")).arg(&file).arg(kind).arg(text(&account,"account")).arg(text(&account,"reference")).status().unwrap();
        assert!(next.success());
        k.db.client()
            .execute("UPDATE bank.receiving_accounts SET retry_ms=0", &[])
            .unwrap();
        k.door.run_bank_orders().unwrap();
    };
    for _ in 0..2 {
        send("deposit");
        assert_eq!(k.money().holds(HOLDER, None, "USDC"), "43.45");
        assert!(open(HOLDER).compact().contains("missing"));
        assert!(open(HOLDER).compact().contains("credited"));
        assert!(!open(OTHER).compact().contains("in-one"));
    }
    for _ in 0..2 {
        send("recall");
        assert_eq!(k.money().holds(HOLDER, None, "USDC"), "40");
        assert!(open(HOLDER).compact().contains("recalled"));
    }

    // A bill that was set up long ago for somebody else starts anew when it is sent to a new payee.
    k.money().fund(HOLDER, None, "USDC", "4000");
    let quote = |minor: &str| {
        let q = Json::obj([("payee", Json::str(&payee)), ("minor", Json::str(minor))]);
        text(
            &call(&k, HOLDER, CUSTOMER, "bankPay.quote", &q).ok(),
            "debit",
        )
    };
    let large = |source: &str, id: &str, first: i64, minor: &str| {
        call(
            &k,
            HOLDER,
            CUSTOMER,
            "bankPay.schedule",
            &Json::obj([
                ("id", Json::str(id)),
                ("payee", Json::str(&payee)),
                ("minor", Json::str(minor)),
                ("currency", Json::str("GBP")),
                ("fee", Json::str("0")),
                ("debit", Json::str(quote(minor))),
                ("cadence", Json::str("once")),
                ("times", Json::str("1")),
                ("source", Json::str(source)),
                ("firstMs", Json::str(first.to_string())),
            ]),
        )
    };
    let leaves = |order: &Json| text(order, "leavesMs").parse::<i64>().unwrap();
    let moved_id = uuid();
    let due = k.door.now().0;
    let debit: i64 = quote("96000").parse().unwrap();
    assert!(debit > 100_000 && debit < 200_000);
    k.db.client().execute("INSERT INTO bank.dated_bills (id,user_id,label,amount,due_at,stage,retry_at,set_up_at) VALUES ($1::text::uuid,$2,'Old rent',$4::bigint::numeric/100,timestamptz 'epoch'+$3::bigint * interval '1 millisecond','waiting',now(),now()-interval '3 days')",&[&moved_id,&HOLDER,&due,&debit]).unwrap();
    let moved = large("bill", &moved_id, due, "96000").ok();
    assert_eq!(text(&moved, "stage"), "reserved");
    assert!((due + 86_399_000..due + 86_460_000).contains(&leaves(&moved)));
    let told = k.bus.sent();
    assert_eq!(told.len(), 1);
    assert_eq!(told[0].0, "intafaced.bank.new_payee_bill.created");
    // Two transfers for now share the day with the card and every other way out: the first goes, the second is refused and stays theirs.
    let first = large("new", &uuid(), k.door.now().0, "64000").ok();
    assert_eq!(text(&first, "stage"), "accepted");
    let free = k.money().holds(HOLDER, None, "USDC");
    let over = uuid();
    let refused = large("new", &over, k.door.now().0, "64000");
    assert_eq!(
        refused.code(),
        "bank.personal_transfer_daily_limit_exceeded"
    );
    // Routing an existing, unlabelled bill uses the same remaining room.
    let old = uuid();
    let old_due = k.door.now().0 + 60 * 60 * 1000;
    let old_debit: i64 = quote("32000").parse().unwrap();
    k.db.client().execute("INSERT INTO bank.dated_bills (id,user_id,label,amount,due_at,stage,retry_at,set_up_at) VALUES ($1::text::uuid,$2,'Water',$4::bigint::numeric/100,timestamptz 'epoch'+$3::bigint * interval '1 millisecond','waiting',now(),now()-interval '3 days')",&[&old,&HOLDER,&old_due,&old_debit]).unwrap();
    assert_eq!(
        large("bill", &old, old_due, "32000").code(),
        "bank.personal_transfer_daily_limit_exceeded"
    );
    let untouched: bool =
        k.db.client()
            .query_one(
                "SELECT NOT bank_routed FROM bank.dated_bills WHERE id=$1::text::uuid",
                &[&old],
            )
            .unwrap()
            .get(0);
    assert!(untouched);
    let price = Json::obj([("payee", Json::str(&payee)), ("minor", Json::str("64000"))]);
    let price = call(&k, HOLDER, CUSTOMER, "bankPay.quote", &price).ok();
    let price = price.get("preview").unwrap();
    assert!(amt(&text(price, "nowLeft")) < amt("250"));
    assert!(amt(&text(price, "dayLeft")) > amt("3000"));
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), free);
    k.door.run_bank_orders().unwrap();
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), free);
    let left: i64 = k
        .door
        .partner()
        .partner
        .as_ref()
        .unwrap()
        .lock()
        .limits(HOLDER, "USDC", k.door.now())
        .map(|l| {
            (l.used_today.scaled() / 10_000_000_000_000_000)
                .try_into()
                .unwrap()
        })
        .unwrap();
    assert_eq!(left, quote("64000").parse::<i64>().unwrap());
    // One that is kept for the day after tomorrow is a bill, and the first money to somebody new waits.
    // Nothing of the refused one was written down, so it can be asked again under its own name.
    let second = large("new", &over, k.door.now().0 + 2 * 86_400_000, "64000").ok();
    assert_eq!(text(&second, "stage"), "reserved");
    // A day after it was set up it goes.
    k.db.client()
        .execute(
            "UPDATE bank.dated_bills SET set_up_at=now()-interval '25 hours' WHERE id=$1::text::uuid",
            &[&moved_id],
        )
        .unwrap();
    k.db.client()
        .execute("UPDATE bank.bank_orders SET retry_ms=0", &[])
        .unwrap();
    k.door.run_bank_orders().unwrap();
    let sent = |id: &str| -> bool {
        k.db.client()
            .query_one(
                "SELECT sent_at IS NOT NULL FROM bank.dated_bills WHERE id=$1::text::uuid",
                &[&id],
            )
            .unwrap()
            .get(0)
    };
    assert!(sent(&moved_id));
    assert!(!sent(&text(&second, "id")));

    // A monthly payment to somebody new is one notice, not one for every date.
    let before = k.bus.sent().len();
    let month = Json::obj([
        ("id", Json::str(uuid())),
        ("payee", Json::str(&payee)),
        ("minor", Json::str("64000")),
        ("currency", Json::str("GBP")),
        ("fee", Json::str("0")),
        ("debit", Json::str(quote("64000"))),
        ("cadence", Json::str("monthly")),
        ("times", Json::str("3")),
        ("source", Json::str("new")),
        (
            "firstMs",
            Json::str((k.door.now().0 + 20 * 86_400_000).to_string()),
        ),
    ]);
    call(&k, HOLDER, CUSTOMER, "bankPay.schedule", &month).ok();
    k.door.run_bank_orders().unwrap();
    assert_eq!(k.bus.sent().len(), before + 1);
}

#[test]
fn a_named_bill_holds_one_amount_until_cancelled_and_the_same_invoice_can_be_reviewed_again() {
    let bank = PretendBank::start();
    let Some(mut k) = with_settings(Opts::default(), bank.settings()) else {
        return;
    };
    k.door = k.door.with_transfers(Wiring {
        recipients: Box::<MemoryIdentity>::default(),
        lock: Box::<MemoryIdentity>::default(),
        extras: Box::<MemoryIdentity>::default(),
        bus: Box::new(k.bus.clone()),
        ..Wiring::none()
    });
    k.money().fund(HOLDER, None, "USDC", "2000");
    let payee = uuid();
    call(
        &k,
        HOLDER,
        CUSTOMER,
        "bankPay.save",
        &Json::obj([
            ("id", Json::str(&payee)),
            ("country", Json::str("US")),
            ("name", Json::str("Test Apartment")),
            ("account", Json::str("0000000001")),
            ("bank", Json::str("000000000")),
        ]),
    )
    .ok();
    let now = k.door.now().0;
    let later = now + 90_000_000;
    let send = |id: &str, name: &str, reference: &str, previous: &str, first: i64| {
        call(
            &k,
            HOLDER,
            CUSTOMER,
            "bankPay.schedule",
            &Json::obj([
                ("id", Json::str(id)),
                ("payee", Json::str(&payee)),
                ("minor", Json::str("120001")),
                ("currency", Json::str("USD")),
                ("fee", Json::str("0")),
                ("debit", Json::str("120001")),
                ("cadence", Json::str("once")),
                ("times", Json::str("1")),
                ("source", Json::str("bill")),
                ("firstMs", Json::str(first.to_string())),
                ("billLabel", Json::str(name)),
                ("reference", Json::str(reference)),
                ("previousInvoice", Json::str(previous)),
            ]),
        )
    };
    for due in [now + 60_000, now + 86_400_000] {
        assert_eq!(
            send(&uuid(), "Rent", "JAN-1", "first", due).code(),
            "bank.personal_transfer_daily_limit_exceeded"
        );
        assert_eq!(k.money().holds(HOLDER, None, "USDC"), "2000");
    }
    for (cadence, times) in [("weekly", "2"), ("monthly", "12")] {
        let plan = uuid();
        let tried = call(
            &k,
            HOLDER,
            CUSTOMER,
            "bankPay.schedule",
            &Json::obj([
                ("id", Json::str(&plan)),
                ("payee", Json::str(&payee)),
                ("minor", Json::str("120001")),
                ("currency", Json::str("USD")),
                ("fee", Json::str("0")),
                ("debit", Json::str("120001")),
                ("cadence", Json::str(cadence)),
                ("times", Json::str(times)),
                ("source", Json::str("new")),
                ("firstMs", Json::str((now + 86_400_000).to_string())),
            ]),
        );
        assert_eq!(tried.code(), "bank.personal_transfer_daily_limit_exceeded");
        assert!(
            k.db.client()
                .query_opt(
                    "SELECT 1 FROM bank.bank_plans WHERE id=$1::text::uuid",
                    &[&plan]
                )
                .unwrap()
                .is_none()
        );
    }
    let id = uuid();
    for _ in 0..2 {
        let held = send(&id, "Rent", "JAN-1", "first", later).ok();
        assert_eq!(text(&held, "stage"), "reserved");
        assert_eq!(text(&held, "billLabel"), "Rent");
        assert_eq!(text(&held, "dueMs"), later.to_string());
        assert!(held.get("leavesMs").is_none());
        assert_eq!(k.money().holds(HOLDER, None, "USDC"), "799.99");
    }
    // The pot says whose bill it is and when it is due, in whichever pot it lies, and to its owner alone.
    let waits = |user: &str| {
        let list = call(
            &k,
            user,
            CUSTOMER,
            "spaces.list",
            &Json::obj([("limit", Json::int(200))]),
        );
        let Json::Array(rows) = list.ok() else {
            panic!("spaces")
        };
        rows.iter()
            .filter_map(|r| {
                r.get("setAside").map(|why| {
                    (
                        text(r, "balance"),
                        text(why, "for"),
                        text(why, "name"),
                        text(why, "dueAt"),
                    )
                })
            })
            .collect::<Vec<_>>()
    };
    let day = service_kit::time::Instant(later).iso();
    let rent = |much: &str| {
        vec![(
            much.to_owned(),
            "bill".to_owned(),
            "Rent".to_owned(),
            day.clone(),
        )]
    };
    assert_eq!(waits(HOLDER), rent("1200.01"));
    assert_eq!(waits(OTHER), []);
    assert_ne!(send(&id, "Other", "JAN-1", "first", later).0, 200);
    assert_ne!(send(&uuid(), "rent", "JAN-2", &id, later).0, 200);
    for _ in 0..2 {
        call(
            &k,
            HOLDER,
            CUSTOMER,
            "bankPay.cancel",
            &Json::obj([("id", Json::str(&id))]),
        )
        .ok();
        assert_eq!(k.money().holds(HOLDER, None, "USDC"), "2000");
    }
    assert_eq!(
        text(&send(&id, "Rent", "JAN-1", "first", later).ok(), "stage"),
        "cancelled"
    );
    let next = uuid();
    assert_eq!(
        text(&send(&next, "Rent", "JAN-1", &id, later).ok(), "stage"),
        "reserved"
    );
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "799.99");
    // A new recipient still has to wait when another early payment went out within a day.
    k.db.client().execute("INSERT INTO bank.dated_bills (id,user_id,label,amount,due_at,stage,retry_at,receipt,early,sent_at,payee) VALUES ($1::text::uuid,$2,'Earlier',500,now(),'paid',now(),'test-paid',true,timestamptz 'epoch'+$3::bigint * interval '1 millisecond','earlier')",&[&uuid(),&HOLDER,&now]).unwrap();
    let soon = now + 3_600_000;
    let small = call(
        &k,
        HOLDER,
        CUSTOMER,
        "bankPay.schedule",
        &Json::obj([
            ("id", Json::str(uuid())),
            ("payee", Json::str(&payee)),
            ("minor", Json::str("60000")),
            ("debit", Json::str("60000")),
            ("currency", Json::str("USD")),
            ("fee", Json::str("0")),
            ("cadence", Json::str("once")),
            ("times", Json::str("1")),
            ("source", Json::str("bill")),
            ("billLabel", Json::str("Rent")),
            ("firstMs", Json::str(soon.to_string())),
        ]),
    )
    .ok();
    assert_eq!(text(&small, "stage"), "reserved");
    assert!(text(&small, "leavesMs").parse::<i64>().unwrap() >= now + 86_400_000);
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "199.99");
    let mut all = waits(HOLDER);
    all.sort();
    let soon = service_kit::time::Instant(soon).iso();
    let within_a_day = ("600".to_owned(), "bill".to_owned(), "Rent".to_owned(), soon);
    assert_eq!(all, [rent("1200.01"), vec![within_a_day]].concat());
}

#[test]
fn a_scheduled_bank_transfer_checks_the_owner_at_each_step() {
    use svc_bank::transfers::ports::{Extras, LockState, Pauses};
    let bank = PretendBank::start();
    let Some(mut k) = with_settings(Opts::default(), bank.settings()) else {
        return;
    };
    let bus = k.bus.clone();
    let identity = |frozen: bool, limited: bool, missed: Option<i64>| {
        let lock = MemoryIdentity::default();
        lock.locks.lock().unwrap().insert(
            HOLDER.into(),
            LockState {
                locked: false,
                self_frozen: frozen,
                unlocks_at: None,
            },
        );
        if let Some(due) = missed {
            lock.pauses.lock().unwrap().insert(
                HOLDER.into(),
                Pauses {
                    observed: 0,
                    periods: vec![(due, Some(due + 1))],
                },
            );
        }
        let extras = MemoryIdentity::default();
        if limited {
            extras.set_extras(
                HOLDER,
                Extras {
                    controls: vec!["known_locations".into()],
                    allowance: Some(("5".into(), "USDC".into())),
                },
            );
        }
        Wiring {
            recipients: Box::<MemoryIdentity>::default(),
            lock: Box::new(lock),
            extras: Box::new(extras),
            bus: Box::new(bus.clone()),
            ..Wiring::none()
        }
    };
    k.door = k.door.with_transfers(identity(false, false, None));
    k.money().fund(HOLDER, None, "USDC", "50");
    let payee = uuid();
    call(
        &k,
        HOLDER,
        CUSTOMER,
        "bankPay.save",
        &Json::obj([
            ("id", Json::str(&payee)),
            ("country", Json::str("US")),
            ("name", Json::str("Test Apartment")),
            ("account", Json::str("0000000001")),
            ("bank", Json::str("000000000")),
        ]),
    )
    .ok();
    let now = k.door.now().0;
    let plan = |id: &str| {
        Json::obj([
            ("id", Json::str(id)),
            ("payee", Json::str(&payee)),
            ("minor", Json::str("1000")),
            ("debit", Json::str("1000")),
            ("fee", Json::str("0")),
            ("currency", Json::str("USD")),
            ("source", Json::str("new")),
            ("times", Json::str("1")),
            ("cadence", Json::str("once")),
            ("firstMs", Json::str((now + 60_000).to_string())),
        ])
    };
    let id = uuid();
    k.door = k.door.with_transfers(identity(false, true, None));
    assert_eq!(
        call(&k, HOLDER, CUSTOMER, "bankPay.schedule", &plan(&id)).code(),
        "bank.extra_controls_pending"
    );
    k.door = k.door.with_transfers(identity(false, false, None));
    call(&k, HOLDER, CUSTOMER, "bankPay.schedule", &plan(&id)).ok();
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "40");
    k.door = k.door.with_transfers(identity(true, false, None));
    let cancel = Json::obj([("id", Json::str(&id))]);
    call(&k, HOLDER, CUSTOMER, "bankPay.cancel", &cancel).ok();
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "40");
    k.door = k.door.with_transfers(identity(false, false, None));
    let tick = |k: &crate::card_ops_kit::Kit| {
        k.db.client()
            .execute("UPDATE bank.bank_orders SET retry_ms=0", &[])
            .unwrap();
        k.door.run_bank_orders().unwrap();
    };
    tick(&k);
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "50");
    // Under a stop of ours they can still call a payment off, and nothing new goes.
    let id = uuid();
    call(&k, HOLDER, CUSTOMER, "bankPay.schedule", &plan(&id)).ok();
    let lock = MemoryIdentity::default();
    let ours = svc_bank::partner::refuse("bank.posting_frozen", "stopped");
    *lock.lock_failure.lock().unwrap() = Some(ours);
    let mut stopped = identity(false, false, None);
    stopped.lock = Box::new(lock);
    k.door = k.door.with_transfers(stopped);
    let cancel = Json::obj([("id", Json::str(&id))]);
    call(&k, HOLDER, CUSTOMER, "bankPay.cancel", &cancel).ok();
    let refused = call(&k, HOLDER, CUSTOMER, "bankPay.schedule", &plan(&uuid()));
    assert_eq!(refused.code(), "bank.posting_frozen");
    k.door = k.door.with_transfers(identity(false, false, None));
    tick(&k);
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "50");
    let id = uuid();
    call(&k, HOLDER, CUSTOMER, "bankPay.schedule", &plan(&id)).ok();
    // Move the fixture clock past the due date without polling the bank in between.
    let due = now - 1000;
    let set_due = |k: &crate::card_ops_kit::Kit, date: i64| {
        k.db.client()
            .execute(
                "UPDATE bank.bank_orders SET due_ms=$2 WHERE id=$1::text::uuid",
                &[&id, &date],
            )
            .unwrap();
        k.db.client().execute("UPDATE bank.dated_bills SET due_at=timestamptz 'epoch'+$2::bigint*interval '1 millisecond',set_up_at=timestamptz 'epoch'+($2::bigint-60000)*interval '1 millisecond' WHERE id=$1::text::uuid",&[&id,&date]).unwrap();
    };
    set_due(&k, due);
    for (limited, missed) in [(true, None), (false, Some(due))] {
        k.door = k.door.with_transfers(identity(false, limited, missed));
        tick(&k);
        let held:bool=k.db.client().query_one("SELECT stage='reserved' AND sent_at IS NULL FROM bank.dated_bills WHERE id=$1::text::uuid",&[&id]).unwrap().get(0);
        assert!(held);
        assert_eq!(k.money().holds(HOLDER, None, "USDC"), "40");
    }
    // The pause started after this earlier due time. It still needs a choice.
    set_due(&k, due - 7 * 86_400_000);
    tick(&k);
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "40");
    let told = |k: &crate::card_ops_kit::Kit| {
        let sent = k.bus.sent().into_iter();
        sent.filter(|e| e.0 == "intafaced.bank.bill.expired")
            .count()
    };
    assert_eq!(told(&k), 0);
    // Control for the expiry path with no pause in that period.
    k.door = k.door.with_transfers(identity(false, false, None));
    tick(&k);
    tick(&k);
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "50");
    assert_eq!(told(&k), 1);
}

#[test]
fn pay_now_refuses_the_shortfall_without_leaving_an_instruction_while_a_later_invoice_can_be_cancelled()
 {
    let bank = PretendBank::start();
    let Some(mut k) = with_settings(Opts::default(), bank.settings()) else {
        return;
    };
    k.door = k.door.with_transfers(Wiring {
        recipients: Box::<MemoryIdentity>::default(),
        lock: Box::<MemoryIdentity>::default(),
        extras: Box::<MemoryIdentity>::default(),
        bus: Box::new(k.bus.clone()),
        ..Wiring::none()
    });
    k.money().fund(HOLDER, None, "USDC", "151");
    let payee = uuid();
    call(
        &k,
        HOLDER,
        CUSTOMER,
        "bankPay.save",
        &Json::obj([
            ("id", Json::str(&payee)),
            ("country", Json::str("US")),
            ("name", Json::str("Test Apartment")),
            ("account", Json::str("0000000001")),
            ("bank", Json::str("000000000")),
        ]),
    )
    .ok();

    let now = k.door.now().0;
    let id = uuid();
    let ask = |when: &str| {
        call(
            &k,
            HOLDER,
            CUSTOMER,
            "bankPay.schedule",
            &Json::obj([
                ("id", Json::str(&id)),
                ("payee", Json::str(&payee)),
                ("minor", Json::str("16000")),
                ("currency", Json::str("USD")),
                ("fee", Json::str("0")),
                ("debit", Json::str("16000")),
                ("cadence", Json::str("once")),
                ("times", Json::str("1")),
                ("source", Json::str("new")),
                ("firstMs", Json::str(when)),
                ("reference", Json::str("WATER-9")),
                ("previousInvoice", Json::str("first")),
            ]),
        )
    };
    assert_eq!(ask("now").code(), "bank.partner_insufficient_funds");
    let fast_clock = ask(&(k.door.now().0 + 500).to_string());
    assert_eq!(fast_clock.code(), "bank.partner_insufficient_funds");
    assert_eq!(
        fast_clock.message(),
        "You have $151.00 free. Nothing was sent."
    );
    let refused = ask(&now.to_string());
    assert_eq!(refused.code(), "bank.partner_insufficient_funds");
    assert_eq!(
        refused.message(),
        "You have $151.00 free. Nothing was sent."
    );
    for table in [
        "bank_orders",
        "bank_plans",
        "received_invoices",
        "dated_bills",
    ] {
        let n: i64 =
            k.db.client()
                .query_one(&format!("SELECT count(*) FROM bank.{table}"), &[])
                .unwrap()
                .get(0);
        assert_eq!(n, 0, "{table}");
    }
    let later = ask(&(now + 2 * 86_400_000).to_string()).ok();
    assert_eq!(text(&later, "stage"), "waiting");
    assert_eq!(ask("now").code(), "bank.validation_failed");
    assert_eq!(text(&later, "missing"), "900");
    call(
        &k,
        HOLDER,
        CUSTOMER,
        "bankPay.cancel",
        &Json::obj([("id", Json::str(&id))]),
    )
    .ok();
    k.money().fund(HOLDER, None, "USDC", "9");
    k.door.run_bank_orders().unwrap();
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "160");
}

#[test]
fn first_deposits_survive_restart_and_a_closed_account_does_not_stop_another_person() {
    use crate::support::{partner_of, switch};
    use service_kit::pg::Pool;
    use svc_bank::partner::{journal::Postgres, router::Wiring as PartnerWiring};

    let bank = PretendBank::start();
    let Some(mut k) = with_settings(Opts::default(), bank.settings()) else {
        return;
    };
    k.door = k.door.with_transfers(Wiring {
        recipients: Box::<MemoryIdentity>::default(),
        lock: Box::<MemoryIdentity>::default(),
        extras: Box::<MemoryIdentity>::default(),
        ..Wiring::none()
    });
    let file = bank.book();
    let tell = |account: &Json, id: &str, kind: &str| {
        let next = Command::new("node")
            .arg("--input-type=module")
            .arg("-e")
            .arg(r#"
              import {DatabaseSync} from 'node:sqlite';
              import {bankBook} from '../../packages/pretend-rails/src/bank-book.mjs';
              const [,file,kind,account,reference,ref]=process.argv;
              const {incoming}=bankBook(new DatabaseSync(file),Date.now);
              if (!incoming({kind,account,reference,ref,cents:'345'})) throw new Error('test payment');
            "#)
            .current_dir(env!("CARGO_MANIFEST_DIR"))
            .arg(&file).arg(kind).arg(text(account,"account")).arg(text(account,"reference")).arg(id)
            .status().unwrap();
        assert!(next.success());
    };
    // Before the first version wrote the empty Spending account, the
    // assignment alone survived. Recreate that with an in-memory book.
    let older = call(&k, HOLDER, CUSTOMER, "bankPay.receive", &Json::Null).ok();
    let reopen = |people: &[&str]| PartnerWiring {
        partner: Some(partner_of(people).with_journal(Box::new(Postgres(Pool::new(&k.db.url, 1))))),
        freeze: Box::new(k.posting.clone()),
        cash_legs: None,
        pay_in: None,
    };
    k.door = k.door.with_partner(reopen(&[OTHER]));
    let newer = call(&k, OTHER, CUSTOMER, "bankPay.receive", &Json::Null).ok();
    tell(&older, "first-older", "deposit");
    tell(&newer, "first-newer", "deposit");
    k.door = k.door.with_partner(reopen(&[]));
    assert_eq!(
        call(&k, OTHER, CUSTOMER, "bankPay.receive", &Json::Null).ok(),
        newer
    );
    // Put a genuinely disabled owner first in the same batch.
    switch(k.money().0, HOLDER, |s| "on".clone_into(&mut s.custody));
    let due = || {
        k.db.client().execute("UPDATE bank.receiving_accounts SET retry_ms=CASE WHEN user_id=$1 THEN 0 ELSE 1 END", &[&HOLDER]).unwrap();
    };
    due();
    assert!(k.door.run_bank_orders().is_err());
    assert_eq!(k.money().holds(HOLDER, None, "USDC"), "0");
    assert_eq!(k.money().holds(OTHER, None, "USDC"), "3.45");
    tell(&newer, "first-newer", "recall");
    due();
    assert!(k.door.run_bank_orders().is_err());
    assert_eq!(k.money().holds(OTHER, None, "USDC"), "0");
    // A cold start with no explicit switch can recover the older assignment
    // from the matching statement, even with no entry for that user on disk.
    k.door = k.door.with_partner(reopen(&[]));
    for _ in 0..2 {
        due();
        k.door.run_bank_orders().unwrap();
        assert_eq!(k.money().holds(HOLDER, None, "USDC"), "3.45");
        assert_eq!(k.money().holds(OTHER, None, "USDC"), "0");
        assert!(
            call(&k, HOLDER, CUSTOMER, "bankPay.receive", &Json::Null)
                .ok()
                .compact()
                .contains("credited")
        );
        k.door = k.door.with_partner(reopen(&[]));
    }
}
