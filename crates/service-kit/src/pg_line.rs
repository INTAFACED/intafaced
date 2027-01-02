//! The line to the database. Every pool, job and migration connects through [`connect`]. An address with `sslmode=verify-full`
//! is encrypted, and whoever answers has to show a certificate for the name in the address, signed by the authority in the file
//! that `DATABASE_CA_FILE` names, so nobody in between can play the database. There is no mode that encrypts and trusts anybody:
//! `require` is held to the same. Without `sslmode` the line is open, as on a developer's machine; where `APP_ENV` is neither dev nor
//! test, only a database on the same machine, or one that `DATABASE_WITHOUT_ENCRYPTION` names, is reached that way.

use std::sync::{Arc, OnceLock};

use postgres::{Client, NoTls};
use rustls::pki_types::{CertificateDer, pem::PemObject};
use tokio_postgres_rustls::MakeRustlsConnect;

pub const CA_FILE_ENV: &str = "DATABASE_CA_FILE";

#[derive(Debug)]
pub enum LineError {
    /// The address or the authority's file can't be used, so nothing was asked of any database.
    Unusable(String),
    Database(postgres::Error),
}

impl std::fmt::Display for LineError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            LineError::Unusable(why) => f.write_str(why),
            LineError::Database(e) => f.write_str(&crate::pg::db_message(e)),
        }
    }
}

/// The address as the driver reads it, and whether the line has to be encrypted. An unknown `sslmode` is refused, never read as "open".
pub fn read_address(url: &str) -> Result<(String, bool), String> {
    let mut parsed = url::Url::parse(url).map_err(|e| format!("DATABASE_URL: {e}"))?;
    let mode = parsed
        .query_pairs()
        .find(|(name, _)| name == "sslmode")
        .map(|(_, value)| value.into_owned());
    let encrypted = match mode.as_deref() {
        None => return Ok((url.to_owned(), false)),
        Some("disable") => false,
        Some("require" | "verify-full") => true,
        Some(other) => {
            return Err(format!(
                "DATABASE_URL: sslmode={other} is neither verify-full, require nor disable"
            ));
        }
    };
    let rest: Vec<(String, String)> = parsed
        .query_pairs()
        .filter(|(name, _)| name != "sslmode")
        .map(|(name, value)| (name.into_owned(), value.into_owned()))
        .collect();
    let mut query = String::new();
    for (name, value) in rest
        .iter()
        .map(|(n, v)| (n.as_str(), v.as_str()))
        .chain([("sslmode", if encrypted { "require" } else { "disable" })])
    {
        // The driver reads %20 as a space and "+" as a plus.
        let enc = |text: &str| {
            url::form_urlencoded::byte_serialize(text.as_bytes())
                .collect::<String>()
                .replace('+', "%20")
        };
        if !query.is_empty() {
            query.push('&');
        }
        query.push_str(&format!("{}={}", enc(name), enc(value)));
    }
    parsed.set_query(Some(&query));
    Ok((parsed.into(), encrypted))
}

pub fn checked_line(ca_pem: &[u8]) -> Result<MakeRustlsConnect, String> {
    let mut roots = rustls::RootCertStore::empty();
    for cert in CertificateDer::pem_slice_iter(ca_pem) {
        let cert = cert.map_err(|e| format!("{CA_FILE_ENV} holds no readable certificate: {e}"))?;
        roots
            .add(cert)
            .map_err(|e| format!("{CA_FILE_ENV} holds a certificate that can't be used: {e}"))?;
    }
    if roots.is_empty() {
        return Err(format!("{CA_FILE_ENV} holds no certificate"));
    }
    let config = rustls::ClientConfig::builder_with_provider(crate::http::crypto_provider())
        .with_safe_default_protocol_versions()
        .map_err(|e| e.to_string())?
        .with_root_certificates(roots)
        .with_no_client_auth();
    Ok(MakeRustlsConnect::new(config))
}

/// The authority is read once: a new one comes with a new start of the service.
fn our_line() -> Result<MakeRustlsConnect, String> {
    static LINE: OnceLock<Arc<Result<MakeRustlsConnect, String>>> = OnceLock::new();
    LINE.get_or_init(|| {
        Arc::new(
            std::env::var(CA_FILE_ENV)
                .map_err(|_| {
                    format!("DATABASE_URL asks for an encrypted line, and {CA_FILE_ENV} names no authority to check it with")
                })
                .and_then(|path| std::fs::read(&path).map_err(|e| format!("{CA_FILE_ENV} ({path}): {e}")))
                .and_then(|pem| checked_line(&pem)),
        )
    })
    .as_ref()
    .clone()
}

/// The same as packages/db's `overSafeLine`.
fn may_be_open(url: &str, env: &std::collections::BTreeMap<String, String>) -> Result<(), String> {
    if !crate::posture::is_production_posture(env) {
        return Ok(());
    }
    let host = url::Url::parse(url)
        .ok()
        .and_then(|url| url.host_str().map(str::to_lowercase))
        .unwrap_or_default();
    let named = env
        .get("DATABASE_WITHOUT_ENCRYPTION")
        .is_some_and(|names| names.split(',').any(|name| name.trim() == host));
    if named || ["", "localhost", "127.0.0.1", "[::1]"].contains(&host.as_str()) {
        return Ok(());
    }
    Err(format!(
        "the database is on another machine, \"{host}\", and the line to it is not encrypted: put sslmode=verify-full into DATABASE_URL"
    ))
}

pub fn connect(url: &str) -> Result<Client, LineError> {
    let (address, encrypted) = read_address(url).map_err(LineError::Unusable)?;
    if encrypted {
        Client::connect(&address, our_line().map_err(LineError::Unusable)?)
    } else {
        may_be_open(url, &std::env::vars().collect()).map_err(LineError::Unusable)?;
        Client::connect(&address, NoTls)
    }
    .map_err(LineError::Database)
}

#[cfg(test)]
mod tests {
    use super::*;

    // Catches: a real server whose ledger talks to its database in the open because one setting is blank.
    #[test]
    fn a_real_server_reaches_no_other_machine_over_an_open_line() {
        let on = |app_env: &str, url: &str, named: &str| {
            let env = [("APP_ENV", app_env), ("DATABASE_WITHOUT_ENCRYPTION", named)];
            may_be_open(url, &env.map(|(k, v)| (k.to_owned(), v.to_owned())).into()).is_ok()
        };
        let (away, here) = (
            "postgres://a@postgres:5432/b",
            "postgres://a@127.0.0.1:5432/b",
        );
        for real in ["prod", "staging"] {
            assert!(!on(real, away, ""));
            assert!(on(real, here, "") && on(real, away, "other, postgres"));
        }
        assert!(on("dev", away, ""));
    }

    #[test]
    fn an_address_that_asks_for_encryption_never_ends_in_an_open_line() {
        let base = "postgres://svc_ledger:p%40ss@postgres:5432/intafaced";
        assert_eq!(read_address(base), Ok((base.to_owned(), false)));
        for mode in ["verify-full", "require"] {
            let asked = format!("{base}?sslmode={mode}&options=-c%20search_path%3Dledger%2Cpublic");
            let (address, encrypted) = read_address(&asked).unwrap();
            assert!(encrypted);
            assert_eq!(
                address,
                format!("{base}?options=-c%20search_path%3Dledger%2Cpublic&sslmode=require")
            );
        }
        for mode in ["prefer", "allow", "verify-ca", ""] {
            assert!(read_address(&format!("{base}?sslmode={mode}")).is_err());
        }
        assert!(checked_line(b"no certificate").is_err());
    }
}
