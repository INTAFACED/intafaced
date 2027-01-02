use std::collections::BTreeMap;
use std::sync::Arc;

use postgres::{IsolationLevel, Transaction};
use service_kit::http::UreqFetch;
use service_kit::s2s::{CallSigner, Mode, ServiceSigner, s2s_from_env};

use super::ledger::{self, Ledger};
use crate::db::{Store, StoreError, with_client};
use crate::errors::Refusal;

pub fn env_value<'a>(env: &'a BTreeMap<String, String>, key: &str) -> Option<&'a str> {
    env.get(key)
        .map(|v| service_kit::money::js_trim(v))
        .filter(|v| !v.is_empty())
}

pub fn call_signer(
    env: &BTreeMap<String, String>,
    audience: &str,
) -> Result<Option<CallSigner>, String> {
    let secret = env_value(env, "INTERNAL_SERVICE_SECRET");
    let keyed = own_key(env)?;
    if secret.is_none() && !matches!(keyed, Some((_, Mode::Keypair))) {
        return Ok(None);
    }
    Ok(Some(CallSigner::new(
        "svc-bank",
        audience,
        secret.unwrap_or_default(),
        keyed,
    )))
}

/// The bank's own key, with which it signs everything it asks of another service. `None` where no keys are handed out.
pub fn own_key(
    env: &BTreeMap<String, String>,
) -> Result<Option<(Arc<ServiceSigner>, Mode)>, String> {
    let s2s = s2s_from_env(
        env_value(env, "S2S_AUTH_MODE").unwrap_or("off"),
        env_value(env, "S2S_KEYRING"),
        env_value(env, "S2S_SIGNING_KID"),
        env_value(env, "S2S_SIGNING_KEY"),
        "svc-bank",
    )?;
    match (s2s.signer, s2s.mode) {
        (Some(signer), Some(mode)) => Ok(Some((signer, mode))),
        (None, Some(_)) => {
            Err("S2S_AUTH_MODE: svc-bank calls other services and has no key".into())
        }
        (_, None) => Ok(None),
    }
}

pub fn ledger_from_env(env: &BTreeMap<String, String>) -> Result<Box<dyn Ledger>, String> {
    Ok(match call_signer(env, "svc-ledger")? {
        None => Box::new(ledger::Unwired),
        Some(signer) => {
            let base = env_value(env, "LEDGER_URL").unwrap_or("http://localhost:4001");
            Box::new(ledger::HttpLedger {
                base: base.to_owned(),
                signer,
                fetch: Box::new(UreqFetch::new()),
            })
        }
    })
}

pub(crate) fn db<T>(
    store: &Store,
    f: impl FnOnce(&mut postgres::Client) -> Result<T, StoreError>,
) -> Result<T, Refusal> {
    store
        .pool()
        .and_then(|pool| with_client(pool, f))
        .map_err(|e| Refusal::Other(e.message))
}

pub(crate) fn iso(column: &str) -> String {
    format!("to_char({column} AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')")
}

pub(crate) fn refusing_tx<T>(
    store: &Store,
    f: impl FnOnce(&mut Transaction<'_>) -> Result<Result<T, Refusal>, StoreError>,
) -> Result<T, Refusal> {
    let run = || -> Result<Result<T, Refusal>, StoreError> {
        let pool = store.pool()?;
        let mut conn = pool.get()?;
        let client = conn.client()?;
        let mut tx = client
            .build_transaction()
            .isolation_level(IsolationLevel::ReadCommitted)
            .start()?;
        let out = f(&mut tx)?;
        if out.is_ok() {
            tx.commit()?;
        }
        Ok(out)
    };
    run().map_err(|e| Refusal::Other(e.message))?
}
