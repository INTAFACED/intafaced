//! EIP-712 digests and signer recovery, as viem's `hashTypedData` and `recoverAddress` give them (`order/order-signature.ts`
//! for a price order, `auth/order-session.ts` for the wallet's order session). Recovery is `trade-signer`'s, held to viem
//! on recorded inputs (intafaced#14465). This process holds no key and signs nothing.

use sha3::{Digest, Keccak256};

use super::settings::Domain;

fn keccak(parts: &[&[u8]]) -> [u8; 32] {
    let mut h = Keccak256::new();
    for p in parts {
        h.update(p);
    }
    h.finalize().into()
}

/// A uint256 word from a non-negative integer.
fn uint(n: i128) -> Option<[u8; 32]> {
    let u = u128::try_from(n).ok()?;
    let mut w = [0u8; 32];
    w.get_mut(16..)?.copy_from_slice(&u.to_be_bytes());
    Some(w)
}

fn hex_bytes(s: &str) -> Option<Vec<u8>> {
    let d = s.strip_prefix("0x")?;
    if d.len() % 2 != 0 {
        return None;
    }
    (0..d.len())
        .step_by(2)
        .map(|i| d.get(i..i + 2).and_then(|b| u8::from_str_radix(b, 16).ok()))
        .collect()
}

/// An address word: 20 bytes, left-padded.
fn address(s: &str) -> Option<[u8; 32]> {
    let b = hex_bytes(s).filter(|b| b.len() == 20)?;
    let mut w = [0u8; 32];
    w.get_mut(12..)?.copy_from_slice(&b);
    Some(w)
}

fn domain_separator(
    name: &str,
    version: &str,
    chain_id: i64,
    contract: Option<&str>,
) -> Option<[u8; 32]> {
    let chain = uint(i128::from(chain_id))?;
    match contract {
        Some(c) => Some(keccak(&[
            &keccak(&[b"EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"]),
            &keccak(&[name.as_bytes()]),
            &keccak(&[version.as_bytes()]),
            &chain,
            &address(c)?,
        ])),
        None => Some(keccak(&[
            &keccak(&[b"EIP712Domain(string name,string version,uint256 chainId)"]),
            &keccak(&[name.as_bytes()]),
            &keccak(&[version.as_bytes()]),
            &chain,
        ])),
    }
}

/// A price order's message (`PRICE_ORDER_TYPES`), its amounts at 18 places and its expiry in milliseconds.
pub struct PriceOrder<'a> {
    pub variant: &'a str,
    pub maker: &'a str,
    pub token_in: &'a str,
    pub token_out: &'a str,
    pub amount_in: i128,
    pub trigger_price: i128,
    pub min_out: i128,
    pub expiry_ms: i64,
    pub slippage_bps: i64,
}

const PRICE_ORDER_TYPE: &[u8] = b"PriceOrder(string variant,address maker,address tokenIn,address tokenOut,uint256 amountIn,uint256 triggerPrice,uint256 minOut,uint256 expiry,uint256 slippageBps)";

/// `hashTypedData` of a price order for the published domain; `None` where viem would throw.
pub fn price_order_digest(domain: &Domain, o: &PriceOrder<'_>) -> Option<[u8; 32]> {
    let sep = domain_separator(
        &domain.name,
        &domain.version,
        domain.chain_id,
        Some(&domain.verifying_contract),
    )?;
    let st = keccak(&[
        &keccak(&[PRICE_ORDER_TYPE]),
        &keccak(&[o.variant.as_bytes()]),
        &address(o.maker)?,
        &address(o.token_in)?,
        &address(o.token_out)?,
        &uint(o.amount_in)?,
        &uint(o.trigger_price)?,
        &uint(o.min_out)?,
        &uint(i128::from(o.expiry_ms))?,
        &uint(i128::from(o.slippage_bps))?,
    ]);
    Some(keccak(&[b"\x19\x01", &sep, &st]))
}

/// `recoverOrderMaker`: the lowercase address the signature recovers to, or `None`.
pub fn recover_order_maker(domain: &Domain, o: &PriceOrder<'_>, signature: &str) -> Option<String> {
    let digest = price_order_digest(domain, o)?;
    trade_signer::recover_address(&digest, signature).ok()
}

const ORDER_SESSION_TYPE: &[u8] =
    b"OrderSession(address wallet,string scope,string cap,uint256 expiresAt,bytes32 nonce)";

/// The order session's message (`orderSessionTypedData`).
pub struct OrderSession<'a> {
    pub chain_id: i64,
    pub wallet: &'a str,
    pub scope: &'a str,
    pub cap: &'a str,
    pub expires_at_s: i64,
    pub nonce: &'a str,
}

/// `hashTypedData` of an order session (domain `INTAFACED order session`, version 1, no contract).
pub fn order_session_digest(domain_name: &str, s: &OrderSession<'_>) -> Option<[u8; 32]> {
    let sep = domain_separator(domain_name, "1", s.chain_id, None)?;
    let nonce: [u8; 32] = hex_bytes(s.nonce)?.try_into().ok()?;
    let st = keccak(&[
        &keccak(&[ORDER_SESSION_TYPE]),
        &address(s.wallet)?,
        &keccak(&[s.scope.as_bytes()]),
        &keccak(&[s.cap.as_bytes()]),
        &uint(i128::from(s.expires_at_s))?,
        &nonce,
    ]);
    Some(keccak(&[b"\x19\x01", &sep, &st]))
}

/// viem's `getAddress`: the EIP-55 mixed-case form of a 20-byte hex address (any case accepted).
pub fn checksum(addr: &str) -> Option<String> {
    let lower = addr.strip_prefix("0x")?.to_lowercase();
    if lower.len() != 40 || !lower.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let hash = keccak(&[lower.as_bytes()]);
    let mixed: String = lower
        .chars()
        .enumerate()
        .map(|(i, c)| {
            let nibble = hash
                .get(i / 2)
                .map_or(0, |b| if i % 2 == 0 { b >> 4 } else { b & 0x0f });
            if c.is_ascii_alphabetic() && nibble >= 8 {
                c.to_ascii_uppercase()
            } else {
                c
            }
        })
        .collect();
    Some(format!("0x{mixed}"))
}

/// `recoverAddress` on a digest: the lowercase address, or `None` where viem throws.
pub fn recover(digest: &[u8; 32], signature: &str) -> Option<String> {
    trade_signer::recover_address(digest, signature).ok()
}
