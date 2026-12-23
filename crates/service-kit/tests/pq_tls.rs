#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    reason = "a test: a failure is the point"
)]

use std::sync::Arc;

use rustls::NamedGroup;
use service_kit::http::{UreqFetch, tls_config};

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
