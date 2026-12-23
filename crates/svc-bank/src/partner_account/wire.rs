use std::collections::BTreeMap;

use postgres::{IsolationLevel, Transaction};
use service_kit::http::UreqFetch;
use service_kit::s2s::{CallSigner, s2s_from_env};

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
    let Some(secret) = env_value(env, "INTERNAL_SERVICE_SECRET") else {
        return Ok(None);
    };
    let s2s = s2s_from_env(
        env_value(env, "S2S_AUTH_MODE").unwrap_or("off"),
        env_value(env, "S2S_KEYRING"),
        env_value(env, "S2S_SIGNING_KID"),
        env_value(env, "S2S_SIGNING_KEY"),
        "svc-bank",
    )?;
    let keys = match (s2s.signer, s2s.mode) {
        (Some(signer), Some(mode)) => Some((signer, mode)),
        _ => None,
    };
    Ok(Some(CallSigner::new("svc-bank", audience, secret, keys)))
}

pub fn ledger_from_env(env: &BTreeMap<String, String>) -> Result<Box<dyn Ledger>, String> {
    Ok(match call_signer(env, "svc-ledger")? {
        None => Box::new(ledger::Unwired),
        Some(signer) => {
            let base = env_value(env, "LEDGER_URL").unwrap_or("http://localhost:4001");
            Box::new(ledger::HttpLedger {
                base: base.to_owned(),
                post: Some(Box::new(crate::spaces::ports::LedgerHttp::new(
                    base,
                    signer.clone(),
                    Box::new(UreqFetch::new()),
                ))),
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
