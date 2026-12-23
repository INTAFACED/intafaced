use k256::ecdsa::{RecoveryId, Signature, VerifyingKey};
use sha3::{Digest, Keccak256};

use super::Direction;

pub fn own_move_message(
    direction: Direction,
    move_id: &str,
    wallet: &str,
    asset_id: &str,
    amount: &str,
) -> String {
    let title = match direction {
        Direction::In => "INTAFACED move to your trading account",
        Direction::Out => "INTAFACED withdrawal to your wallet",
    };
    [
        title.to_owned(),
        format!("Move: {}", move_id.to_lowercase()),
        format!("Wallet: {}", wallet.to_lowercase()),
        format!("Amount: {amount} {asset_id}"),
        "Signing this proves you control this wallet, so your partner bank can send this amount to it. It moves no funds and approves nothing else.".to_owned(),
    ]
    .join("\n")
}

pub fn personal_message_hash(message: &str) -> [u8; 32] {
    let body = message.as_bytes();
    let mut h = Keccak256::new();
    h.update(format!("\x19Ethereum Signed Message:\n{}", body.len()).as_bytes());
    h.update(body);
    h.finalize().into()
}

fn hex_byte(pair: &[u8]) -> Option<u8> {
    let digit = |c: u8| char::from(c).to_digit(16);
    let hi = digit(*pair.first()?)?;
    let lo = digit(*pair.get(1)?)?;
    u8::try_from(hi * 16 + lo).ok()
}

pub fn recover_personal_sign_address(message: &str, signature: &str) -> Option<String> {
    let sig = service_kit::money::js_trim(signature);
    let hex = sig.strip_prefix("0x")?;
    if hex.len() != 130 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let bytes: Vec<u8> = hex
        .as_bytes()
        .chunks(2)
        .map(hex_byte)
        .collect::<Option<_>>()?;
    let v = *bytes.get(64)?;
    let bit = if v >= 27 { v - 27 } else { v };
    if bit > 1 {
        return None;
    }
    let mut signature = Signature::from_slice(bytes.get(..64)?).ok()?;
    let mut y_odd = bit == 1;
    let low = signature.normalize_s();
    if low != signature {
        signature = low;
        y_odd = !y_odd;
    }
    let id = RecoveryId::new(y_odd, false);
    let key =
        VerifyingKey::recover_from_prehash(&personal_message_hash(message), &signature, id).ok()?;
    let point = key.to_sec1_point(false);
    let full = point.as_bytes();
    let hash = Keccak256::digest(full.get(1..)?);
    let tail = hash.get(12..)?;
    Some(format!(
        "0x{}",
        tail.iter().map(|b| format!("{b:02x}")).collect::<String>()
    ))
}
