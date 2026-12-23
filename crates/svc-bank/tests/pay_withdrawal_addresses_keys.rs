#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use std::collections::BTreeMap;
use std::sync::Arc;

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use service_kit::http::{Fetch, FetchError, HttpRequest, HttpResponse};
use service_kit::s2s::{CallSigner, KeyringEntry, Mode, ServiceSigner, system_seconds};
use service_kit::s2s_verify::{BodyBind, Incoming, ServiceVerifier, verify_request};

const SECRET: &str = "TEST-shared-service-secret-0000000000000";
const W1: &str = "11111111-1111-4111-8111-111111111111";
const ADDRESS: &str = "0x1111111111111111111111111111111111111111";
const RFC8032_PUBLIC: &str = "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a";

fn unhex(h: &str) -> Vec<u8> {
    (0..h.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&h[i..i + 2], 16).unwrap())
        .collect()
}

fn keyring() -> Vec<KeyringEntry> {
    vec![KeyringEntry {
        kid: "svc-bank.test".to_owned(),
        svc: "svc-bank".to_owned(),
        use_: "s2s".to_owned(),
        x: URL_SAFE_NO_PAD.encode(unhex(RFC8032_PUBLIC)),
    }]
}

struct PayDoor {
    verifier: ServiceVerifier,
    mode: Mode,
}

impl Fetch for PayDoor {
    fn fetch(&self, req: &HttpRequest) -> Result<HttpResponse, FetchError> {
        let body = req.body.clone().unwrap_or_default();
        let auth = verify_request(
            &Incoming {
                method: &req.method,
                url: req.url.strip_prefix("http://pay.internal").unwrap(),
                headers: &req.headers,
                body: Some(body.as_bytes()),
            },
            Some(&self.verifier),
            Some(SECRET),
            self.mode,
            BodyBind::Require,
            system_seconds(),
        );
        Ok(if auth.service.as_deref() == Some("svc-bank") {
            HttpResponse {
                status: 200,
                body: format!(
                    r#"{{"addresses":[{{"withdrawalId":"{W1}","address":"{ADDRESS}"}}]}}"#
                ),
            }
        } else {
            HttpResponse {
                status: 401,
                body: r#"{"code":"pay.unauthenticated"}"#.to_owned(),
            }
        })
    }
}

fn read_through_wiring(
    secret: &str,
    s2s: Option<(Arc<ServiceSigner>, Mode)>,
    door_mode: Mode,
) -> Option<BTreeMap<String, String>> {
    let source: BTreeMap<String, String> = [
        (
            "EDGE_PRINCIPAL_SECRET",
            "placeholder-bank-env-parity-edge-secret-long",
        ),
        ("INTERNAL_SERVICE_SECRET", SECRET),
        ("APP_ENV", "test"),
        (
            "DATABASE_URL",
            "postgres://bank:bank@localhost:5432/bank_test",
        ),
        ("DATABASE_POOL_MAX", "4"),
        ("TRANSFER_BATCH_SIZE", "200"),
        ("LOAN_QUOTE_ASSET_ID", "USDC"),
        ("LOAN_SWEEP_BATCH_SIZE", "100"),
        ("PAY_URL", "http://pay.internal"),
    ]
    .iter()
    .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
    .collect();
    let env = svc_bank::env::load(&source).map_err(|e| e.message).unwrap();
    let sign = |audience: &str| CallSigner::new("svc-bank", audience, secret, s2s.clone());
    let fetch = || -> Box<dyn Fetch> {
        Box::new(PayDoor {
            verifier: ServiceVerifier::new("svc-pay", &keyring(), system_seconds)
                .unwrap()
                .with_boot_second(0),
            mode: door_mode,
        })
    };
    let wired = svc_bank::activity::feed::wiring(&svc_bank::activity::Build {
        env: &env,
        signer: &sign,
        fetch: &fetch,
    })
    .unwrap();
    wired.pay.unwrap().addresses_for("u1", &[W1.to_owned()])
}

#[test]
fn the_shared_secret_alone_is_refused_in_keypair_mode_and_answers_none() {
    assert_eq!(read_through_wiring(SECRET, None, Mode::Keypair), None);
}
