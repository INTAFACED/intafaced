//! Every outgoing TLS call agrees the hybrid post-quantum key exchange X25519MLKEM768 where the far end has it, and
//! X25519 exactly as before where it does not (intafaced#12935: traffic recorded today must not be readable by a later
//! quantum computer, and no call may fail for a far end without ML-KEM).
//!
//! The live test makes a real TLS 1.3 handshake with the venue, `api.hyperliquid.xyz`, with the crypto every `ureq`
//! agent is given (`service_kit::http::tls_config`), and reads the group the two ends agreed.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point, and a short hello's out-of-range index is one"
)]

use std::net::TcpStream;
use std::sync::Arc;
use std::time::Duration;

use rustls::pki_types::ServerName;
use rustls::{ClientConfig, ClientConnection, NamedGroup, RootCertStore};
use service_kit::http::{UreqFetch, tls_config};

const VENUE: &str = "api.hyperliquid.xyz";

/// The crypto an agent made by `UreqFetch` (and every agent given `tls_config`) carries.
fn agent_provider() -> Arc<rustls::crypto::CryptoProvider> {
    let fetch = UreqFetch::new();
    fetch
        .tls()
        .unversioned_rustls_crypto_provider()
        .clone()
        .expect(
            "UreqFetch's agent has no rustls provider: ureq would panic on its first https call",
        )
}

fn client_config(provider: Arc<rustls::crypto::CryptoProvider>) -> Arc<ClientConfig> {
    let roots = RootCertStore {
        roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
    };
    Arc::new(
        ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_root_certificates(roots)
            .with_no_client_auth(),
    )
}

#[test]
fn every_agent_offers_the_hybrid_group_first_and_x25519_beside_it() {
    let shared = tls_config();
    for provider in [
        agent_provider(),
        shared.unversioned_rustls_crypto_provider().clone().unwrap(),
    ] {
        let groups: Vec<NamedGroup> = provider.kx_groups.iter().map(|g| g.name()).collect();
        assert_eq!(
            groups.first(),
            Some(&NamedGroup::X25519MLKEM768),
            "{groups:?}"
        );
        assert!(groups.contains(&NamedGroup::X25519), "{groups:?}");
    }
}

/// The key shares a ClientHello carries, read from its bytes: the record, the handshake header, then the hello's fields
/// up to its extensions, and the `key_share` extension (51) among them.
fn client_hello_key_shares(hello: &[u8]) -> Vec<u16> {
    let u16_at = |i: usize| u16::from_be_bytes([hello[i], hello[i + 1]]);
    assert_eq!(hello[0], 22, "not a handshake record");
    assert_eq!(hello[5], 1, "not a ClientHello");
    let mut i = 5 + 4 + 2 + 32; // record header, handshake header, legacy_version, random
    i += 1 + usize::from(hello[i]); // session id
    i += 2 + usize::from(u16_at(i)); // cipher suites
    i += 1 + usize::from(hello[i]); // compression methods
    let end = i + 2 + usize::from(u16_at(i));
    i += 2;
    while i < end {
        let (kind, len) = (u16_at(i), usize::from(u16_at(i + 2)));
        if kind == 51 {
            let mut shares = Vec::new();
            let mut j = i + 4 + 2;
            while j < i + 4 + len {
                shares.push(u16_at(j));
                j += 4 + usize::from(u16_at(j + 2));
            }
            return shares;
        }
        i += 4 + len;
    }
    panic!("the ClientHello carries no key_share extension");
}

/// A far end without ML-KEM still agrees at once, with no extra round trip: the very first hello carries an X25519
/// share beside the hybrid one, so it picks X25519 exactly as it did before the hybrid group was offered.
#[test]
fn the_first_hello_carries_a_hybrid_share_and_an_x25519_share() {
    let mut conn = ClientConnection::new(
        client_config(agent_provider()),
        ServerName::try_from(VENUE).unwrap(),
    )
    .unwrap();
    let mut hello = Vec::new();
    conn.write_tls(&mut hello).unwrap();
    assert_eq!(
        client_hello_key_shares(&hello),
        vec![
            u16::from(NamedGroup::X25519MLKEM768),
            u16::from(NamedGroup::X25519)
        ]
    );
}

/// A real handshake with the venue over the internet: the group agreed is X25519MLKEM768. The group is settled by the
/// server's hello, before its certificate is checked; the certificate must check, except that it reads as expired or
/// not yet valid when the run's clock is moved (CI's "a year ahead" runs this too, with the venue's real certificate).
#[test]
fn the_venue_agrees_x25519mlkem768_with_a_rust_service() {
    let addr = std::net::ToSocketAddrs::to_socket_addrs(&(VENUE, 443))
        .unwrap()
        .next()
        .unwrap();
    let mut sock = TcpStream::connect_timeout(&addr, Duration::from_secs(10)).unwrap();
    sock.set_read_timeout(Some(Duration::from_secs(10)))
        .unwrap();
    sock.set_write_timeout(Some(Duration::from_secs(10)))
        .unwrap();
    let mut conn = ClientConnection::new(
        client_config(agent_provider()),
        ServerName::try_from(VENUE).unwrap(),
    )
    .unwrap();
    let mut outcome = Ok(());
    while conn.is_handshaking() {
        if let Err(e) = conn.complete_io(&mut sock) {
            outcome = Err(e);
            break;
        }
    }
    if let Err(e) = outcome {
        let cert = e
            .get_ref()
            .and_then(|inner| inner.downcast_ref::<rustls::Error>());
        assert!(
            matches!(
                cert,
                Some(rustls::Error::InvalidCertificate(
                    rustls::CertificateError::ExpiredContext { .. }
                        | rustls::CertificateError::NotValidYetContext { .. }
                ))
            ),
            "the handshake with the venue failed: {e}"
        );
    }
    assert_eq!(
        conn.protocol_version(),
        Some(rustls::ProtocolVersion::TLSv1_3)
    );
    assert_eq!(
        conn.negotiated_key_exchange_group().map(|g| g.name()),
        Some(NamedGroup::X25519MLKEM768)
    );
}
