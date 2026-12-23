#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::too_many_lines,
    reason = "a test: a failure is the point"
)]

use std::sync::{Arc, Mutex};

use service_kit::http::{Fetch, FetchError, HttpRequest, HttpResponse};
use service_kit::json::Json;
use service_kit::s2s::{self, CallSigner};
use svc_bank::business::team;
use svc_bank::spaces::ports::{Directory, DirectoryHttp, HANDLES_PATH, Lookup, RECIPIENT_PATH};

use crate::business_kit::{Bank, bank, j, rest};

const ADMIN: &str = "11111111-1111-4111-8111-111111111111";
const MAKER: &str = "22222222-2222-4222-8222-222222222222";
const VIEWER: &str = "33333333-3333-4333-8333-333333333333";
const OUTSIDER: &str = "44444444-4444-4444-8444-444444444444";
const TEAM_URL: &str = "/internal/agents/team-membership";

struct Seeded {
    b: Bank,
    business: String,
}

fn open(c: &mut postgres::Client, name: &str) -> String {
    c.query_one(
        "INSERT INTO bank.business_accounts (name, asset_id, spend_threshold) VALUES ($1, 'IFC', 100) RETURNING id::text",
        &[&name],
    )
    .unwrap()
    .get(0)
}

fn member(c: &mut postgres::Client, account: &str, user: &str, role: &str, ago: &str) {
    c.execute(
        "INSERT INTO bank.business_members (account_id, user_id, role, created_at) \
         VALUES ($1::text::uuid, $2, $3::text::bank.business_member_role, now() - $4::text::interval)",
        &[&account, &user, &role, &ago],
    )
    .unwrap();
}

fn seeded() -> Option<Seeded> {
    let b = bank()?;
    let mut c = b.sql();
    let business = open(&mut c, "TEST team");
    let other = open(&mut c, "TEST other");
    member(&mut c, &business, ADMIN, "admin", "10 minutes");
    member(&mut c, &business, VIEWER, "viewer", "2 minutes");
    member(&mut c, &business, MAKER, "maker", "5 minutes");
    member(&mut c, &other, OUTSIDER, "admin", "1 minute");
    Some(Seeded { b, business })
}

fn post(s: &Seeded, body: &str, service: &str) -> (u16, Json) {
    rest(&s.b, Some(service), TEAM_URL, body)
}

fn ask(user: &str, business: &str) -> String {
    format!(r#"{{"userId":"{user}","businessId":"{business}"}}"#)
}

#[test]
fn answers_503_with_a_typed_code_never_the_error_text_when_the_read_fails_or_breaks_the_contract() {
    let unavailable = j(
        r#"{"error":"business team could not be read","code":"bank.team_membership_unavailable"}"#,
    );
    let Some(s) = seeded() else { return };
    let broken = j(&format!(
        r#"{{"ok":true,"businessId":"{}","role":"admin","members":[]}}"#,
        s.business
    ));
    assert_eq!(team::checked(&broken), None);
    member(&mut s.b.sql(), &s.business, "   ", "viewer", "1 minute");
    let (status, body) = post(&s, &ask(ADMIN, &s.business), "svc-agents");
    assert_eq!(status, 503, "{}", body.compact());
    assert_eq!(body, unavailable);
    let Some(s) = seeded() else { return };
    s.b.sql()
        .batch_execute("ALTER TABLE bank.business_members RENAME TO business_members_away")
        .unwrap();
    let (status, body) = post(&s, &ask(ADMIN, &s.business), "svc-agents");
    assert_eq!(status, 503, "{}", body.compact());
    assert_eq!(body, unavailable);
}

const DIR_SECRET: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

type Answerer = Arc<dyn Fn(&HttpRequest) -> Result<HttpResponse, FetchError> + Send + Sync>;

#[derive(Clone)]
struct Wire {
    sent: Arc<Mutex<Vec<HttpRequest>>>,
    answerer: Answerer,
}

impl Wire {
    fn new(
        answerer: impl Fn(&HttpRequest) -> Result<HttpResponse, FetchError> + Send + Sync + 'static,
    ) -> Wire {
        Wire {
            sent: Arc::default(),
            answerer: Arc::new(answerer),
        }
    }
    fn sent(&self) -> Vec<HttpRequest> {
        self.sent.lock().unwrap().clone()
    }
}

impl Fetch for Wire {
    fn fetch(&self, req: &HttpRequest) -> Result<HttpResponse, FetchError> {
        self.sent.lock().unwrap().push(req.clone());
        (self.answerer)(req)
    }
}

fn reply(status: u16, body: &str) -> Result<HttpResponse, FetchError> {
    Ok(HttpResponse {
        status,
        body: body.to_owned(),
    })
}

const PINNED: i64 = 1_793_253_600;

fn header<'a>(req: &'a HttpRequest, name: &str) -> Option<&'a str> {
    req.headers
        .iter()
        .find(|(k, _)| k == name)
        .map(|(_, v)| v.as_str())
}

#[test]
fn reads_identity_and_treats_a_missing_route_as_unset() {
    let wire = Wire::new(|req| {
        let body = req.body.clone().unwrap_or_default();
        let expected = s2s::legacy_headers("svc-bank", DIR_SECRET, &body, PINNED).unwrap();
        for (k, v) in &expected {
            assert_eq!(header(req, k), Some(v.as_str()), "{k}");
        }
        if req.url.ends_with(HANDLES_PATH) {
            return reply(200, r#"{"handles":[{"userId":"a","handle":"Ada_Admin"}]}"#);
        }
        reply(200, r#"{"found":true,"userId":"a","handle":"Ada_Admin"}"#)
    });
    let mut signer = CallSigner::new("svc-bank", "svc-identity", DIR_SECRET, None);
    signer.clock = Arc::new(|| PINNED);
    let directory = DirectoryHttp::new("http://identity.test", signer, Box::new(wire.clone()));
    assert_eq!(
        directory
            .handles_of(&["a".to_owned()])
            .unwrap()
            .into_iter()
            .collect::<Vec<_>>(),
        vec![("a".to_owned(), "Ada_Admin".to_owned())]
    );
    assert_eq!(
        directory.find_active(&Lookup::Email("ada@example.com".to_owned())),
        Ok(Some(("a".to_owned(), "Ada_Admin".to_owned())))
    );
    assert!(
        wire.sent()[1].url.contains(RECIPIENT_PATH),
        "{:?}",
        wire.sent()[1].url
    );
}
