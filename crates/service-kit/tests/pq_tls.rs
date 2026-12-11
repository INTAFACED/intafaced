#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point, and a short hello's out-of-range index is one"
)]

use std::sync::Arc;

use rustls::pki_types::ServerName;
use rustls::{ClientConfig, ClientConnection, NamedGroup, RootCertStore};
use service_kit::http::{UreqFetch, tls_config};

const VENUE: &str = "api.hyperliquid.xyz";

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

fn client_hello_key_shares(hello: &[u8]) -> Vec<u16> {
    let u16_at = |i: usize| u16::from_be_bytes([hello[i], hello[i + 1]]);
    assert_eq!(hello[0], 22, "not a handshake record");
    assert_eq!(hello[5], 1, "not a ClientHello");
    let mut i = 5 + 4 + 2 + 32;
    i += 1 + usize::from(hello[i]);
    i += 2 + usize::from(u16_at(i));
    i += 1 + usize::from(hello[i]);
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
