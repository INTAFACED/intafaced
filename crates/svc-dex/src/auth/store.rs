//! What the order session remembers (`auth/session-store.ts`): spent nonces, signed-out sessions and, per wallet, when
//! "sign out everywhere" was pressed. One JSON file, `dex.auth.json`, beside the orders. Entries live only until what they
//! guard would have expired anyway.

use std::path::{Path, PathBuf};

use service_kit::json::{self, Json};

/// `SessionStore`.
pub trait Store: Send {
    /// True the first time `nonce` is spent.
    fn spend_nonce(&mut self, nonce: &str, until: i64) -> Result<bool, String>;
    fn revoke_session(&mut self, sid: &str, until: i64) -> Result<(), String>;
    fn revoke_wallet_before(&mut self, wallet: &str, at: i64) -> Result<(), String>;
    fn revoked(&self, sid: &str, wallet: &str, issued_at: f64) -> bool;
}

/// A table in insertion order, as a JavaScript object keeps non-index keys.
type Table = Vec<(String, f64)>;

/// `FileSessionStore`.
pub struct FileStore {
    path: PathBuf,
    nonces: Table,
    revoked: Table,
    before: Table,
    now: fn() -> i64,
}

fn table(v: Option<&Json>) -> Table {
    match v {
        Some(Json::Object(f)) => f
            .iter()
            .map(|(k, v)| {
                (
                    k.clone(),
                    if let Json::Number(n) = v {
                        *n
                    } else {
                        f64::NAN
                    },
                )
            })
            .collect(),
        _ => Vec::new(),
    }
}

fn set(t: &mut Table, key: &str, value: f64) {
    match t.iter_mut().find(|(k, _)| k == key) {
        Some(e) => e.1 = value,
        None => t.push((key.to_owned(), value)),
    }
}

fn to_json(t: &Table) -> Json {
    Json::Object(
        t.iter()
            .map(|(k, v)| (k.clone(), Json::Number(*v)))
            .collect(),
    )
}

#[expect(
    clippy::cast_precision_loss,
    reason = "milliseconds since the epoch, exact in f64"
)]
fn ms(n: i64) -> f64 {
    n as f64
}

impl FileStore {
    pub fn open(dir: &Path, now: fn() -> i64) -> Result<FileStore, String> {
        let path = dir.join("dex.auth.json");
        let (nonces, revoked, before) = if path.exists() {
            let text = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
            let raw = json::parse(&text).map_err(|e| format!("{e:?}"))?;
            (
                table(raw.get("nonces")),
                table(raw.get("revoked")),
                table(raw.get("before")),
            )
        } else {
            (Vec::new(), Vec::new(), Vec::new())
        };
        Ok(FileStore {
            path,
            nonces,
            revoked,
            before,
            now,
        })
    }

    fn prune(&mut self) {
        let at = ms((self.now)());
        self.nonces
            .retain(|(_, until)| until.partial_cmp(&at) != Some(std::cmp::Ordering::Less));
        self.revoked
            .retain(|(_, until)| until.partial_cmp(&at) != Some(std::cmp::Ordering::Less));
    }

    fn flush(&self) -> Result<(), String> {
        let body = Json::obj([
            ("nonces", to_json(&self.nonces)),
            ("revoked", to_json(&self.revoked)),
            ("before", to_json(&self.before)),
        ])
        .compact();
        crate::order::book::atomic_write(&self.path, &body)
    }
}

impl Store for FileStore {
    fn spend_nonce(&mut self, nonce: &str, until: i64) -> Result<bool, String> {
        self.prune();
        if self.nonces.iter().any(|(k, _)| k == nonce) {
            return Ok(false);
        }
        self.nonces.push((nonce.to_owned(), ms(until)));
        self.flush()?;
        Ok(true)
    }

    fn revoke_session(&mut self, sid: &str, until: i64) -> Result<(), String> {
        set(&mut self.revoked, sid, ms(until));
        self.flush()
    }

    fn revoke_wallet_before(&mut self, wallet: &str, at: i64) -> Result<(), String> {
        set(&mut self.before, &wallet.to_lowercase(), ms(at));
        self.flush()
    }

    fn revoked(&self, sid: &str, wallet: &str, issued_at: f64) -> bool {
        if self.revoked.iter().any(|(k, _)| k == sid) {
            return true;
        }
        let w = wallet.to_lowercase();
        self.before
            .iter()
            .find(|(k, _)| *k == w)
            .is_some_and(|(_, before)| issued_at <= *before)
    }
}
