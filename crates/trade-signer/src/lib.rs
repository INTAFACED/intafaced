//! svc-trade's signature check in Rust, as a shadow only (#14465).
//!
//! The TypeScript it mirrors is `assertSignatureRecovers` in `services/svc-trade/src/venue/user-venue-door.ts`: hash the
//! prepared EIP-712 typed data (viem's `hashTypedData`), require it to equal the prepared digest (both lowercased), recover
//! the address that signed that digest (viem's `recoverAddress`, on svc-trade's recovery threads), and require it to be the
//! prepared signer's (lowercased). Any failure on the way is the one refusal, `signature_mismatch`.
//!
//! Nothing serves this crate and no user sees its answer: `tooling/bench/shadow/` runs it beside the TypeScript on the
//! same recorded inputs and compares. It covers the EIP-712 types our venues sign (string, bool, address, bytes, bytesN,
//! uintN, intN, structs and arrays of them); a value outside what it reads exactly as viem does is `Unsupported`, which
//! the check answers as a mismatch, and the shadow counts every input on which that differs from the TypeScript.

use k256::ecdsa::{RecoveryId, Signature, VerifyingKey};
use serde_json::{Map, Value};
use sha3::{Digest, Keccak256};

/// Why the Rust could not produce a digest or an address. The door answers every one as `signature_mismatch`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refusal {
    /// The typed data is not one viem would hash (a missing type, a bad value).
    BadTypedData(String),
    /// A value this port does not read the way viem does; never guessed.
    Unsupported(String),
    /// The signature bytes do not parse or recover.
    BadSignature(String),
}

/// What the door decides: the signer recovered and matched, or `signature_mismatch`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Verdict {
    Accept,
    SignatureMismatch,
}

/// The whole check, as `assertSignatureRecovers` makes it.
pub fn check_signature(
    typed_data: &Value,
    prepared_digest: &str,
    signature: &str,
    signer: &str,
) -> Verdict {
    let recovered = typed_data_digest(typed_data).ok().and_then(|digest| {
        if to_hex(&digest) == prepared_digest.to_lowercase() {
            recover_address(&digest, signature).ok()
        } else {
            None
        }
    });
    match recovered {
        Some(address) if address == signer.to_lowercase() => Verdict::Accept,
        _ => Verdict::SignatureMismatch,
    }
}

/// `0x` and lowercase hex.
pub fn to_hex(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(2 + bytes.len() * 2);
    out.push_str("0x");
    for byte in bytes {
        out.push(char::from(
            DIGITS.get(usize::from(byte >> 4)).copied().unwrap_or(b'0'),
        ));
        out.push(char::from(
            DIGITS
                .get(usize::from(byte & 0x0f))
                .copied()
                .unwrap_or(b'0'),
        ));
    }
    out
}

fn keccak(parts: &[&[u8]]) -> [u8; 32] {
    let mut hasher = Keccak256::new();
    for part in parts {
        hasher.update(part);
    }
    hasher.finalize().into()
}

/// viem's `isHex` (strict): `0x` then hex digits, any count.
fn parse_hex(value: &str) -> Option<Vec<u8>> {
    let digits = value.strip_prefix("0x")?;
    if !digits.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    // viem reads odd-length hex left-padded to whole bytes (`hexToBytes`, `encodeBytes`).
    let padded = if digits.len() % 2 == 1 {
        format!("0{digits}")
    } else {
        digits.to_owned()
    };
    let mut out = Vec::with_capacity(padded.len() / 2);
    let raw = padded.as_bytes();
    for pair in raw.chunks(2) {
        let text = std::str::from_utf8(pair).ok()?;
        out.push(u8::from_str_radix(text, 16).ok()?);
    }
    Some(out)
}

type Types = Map<String, Value>;

/// The domain fields viem's `getTypesForEIP712Domain` derives from the domain present (not `undefined` or `null`).
fn domain_fields(domain: &Map<String, Value>) -> Value {
    let mut fields = Vec::new();
    for (name, kind) in [
        ("name", "string"),
        ("version", "string"),
        ("chainId", "uint256"),
        ("verifyingContract", "address"),
        ("salt", "bytes32"),
    ] {
        if domain.get(name).is_some_and(|v| !v.is_null()) {
            fields.push(serde_json::json!({ "name": name, "type": kind }));
        }
    }
    Value::Array(fields)
}

/// viem's `hashTypedData`: `keccak256(0x1901 ‖ hashStruct(EIP712Domain, domain) ‖ hashStruct(primaryType, message))`.
pub fn typed_data_digest(typed_data: &Value) -> Result<[u8; 32], Refusal> {
    let object = typed_data
        .as_object()
        .ok_or_else(|| Refusal::BadTypedData("typed data is not an object".into()))?;
    let empty = Map::new();
    let domain = match object.get("domain") {
        None | Some(Value::Null) => &empty,
        Some(Value::Object(d)) => d,
        Some(_) => return Err(Refusal::Unsupported("domain is not an object".into())),
    };
    let given = match object.get("types") {
        Some(Value::Object(t)) => t,
        _ => return Err(Refusal::BadTypedData("types is not an object".into())),
    };
    let mut types = Types::new();
    types.insert("EIP712Domain".into(), domain_fields(domain));
    for (name, fields) in given {
        types.insert(name.clone(), fields.clone());
    }
    validate_types(&types)?;
    let primary = match object.get("primaryType") {
        Some(Value::String(p)) => p.as_str(),
        _ => return Err(Refusal::BadTypedData("primaryType is not text".into())),
    };
    if primary != "EIP712Domain" && !types.contains_key(primary) {
        return Err(Refusal::BadTypedData(format!(
            "primary type {primary} is not in types"
        )));
    }
    let domain_hash = hash_struct("EIP712Domain", domain, &types)?;
    if primary == "EIP712Domain" {
        return Ok(keccak(&[&[0x19, 0x01], &domain_hash]));
    }
    let message = match object.get("message") {
        Some(Value::Object(m)) => m,
        _ => return Err(Refusal::Unsupported("message is not an object".into())),
    };
    let message_hash = hash_struct(primary, message, &types)?;
    Ok(keccak(&[&[0x19, 0x01], &domain_hash, &message_hash]))
}

/// viem's `validateTypedData` over the type list: every struct name is a plain name that is no Solidity type
/// (`validateReference`), and every field's type, used or not, is a struct here or an EIP-712 type (`validateField`).
fn validate_types(types: &Types) -> Result<(), Refusal> {
    for (name, fields) in types {
        let plain = !name.is_empty()
            && name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'$' || b == b':');
        let solidity_like = ["address", "bool", "string"].contains(&name.as_str())
            || ["uint", "int", "bytes"].iter().any(|p| {
                name.strip_prefix(p)
                    .is_some_and(|rest| rest.bytes().all(|b| b.is_ascii_digit()))
            });
        if !plain || solidity_like {
            return Err(Refusal::BadTypedData(format!("struct name {name}")));
        }
        if fields.is_null() {
            continue;
        }
        for (_, field_type) in fields_of(name, types)? {
            let base = base_type(field_type);
            if !types.contains_key(base) && !is_solidity_type(base) {
                return Err(Refusal::BadTypedData(format!("field type {field_type}")));
            }
        }
    }
    Ok(())
}

/// viem's `isSolidityType`: address, bool, string, `bytesRegex`, `integerRegex` (whose size is required here, as
/// `validateField` refuses a bare `int` or `uint`).
fn is_solidity_type(kind: &str) -> bool {
    let sized = |rest: &str, low: u32, high: u32, step: u32| {
        !rest.starts_with('0')
            && rest
                .parse::<u32>()
                .is_ok_and(|n| (low..=high).contains(&n) && n % step == 0)
            && rest.bytes().all(|b| b.is_ascii_digit())
    };
    match kind {
        "address" | "bool" | "string" | "bytes" => true,
        _ => {
            if let Some(rest) = kind.strip_prefix("bytes") {
                sized(rest, 1, 32, 1)
            } else if let Some(rest) = kind
                .strip_prefix("uint")
                .or_else(|| kind.strip_prefix("int"))
            {
                sized(rest, 8, 256, 8)
            } else {
                false
            }
        }
    }
}

fn fields_of<'a>(kind: &str, types: &'a Types) -> Result<Vec<(&'a str, &'a str)>, Refusal> {
    let list = types
        .get(kind)
        .and_then(Value::as_array)
        .ok_or_else(|| Refusal::BadTypedData(format!("{kind} is not a list of fields")))?;
    list.iter()
        .map(|field| {
            match (
                field.get("name").and_then(Value::as_str),
                field.get("type").and_then(Value::as_str),
            ) {
                (Some(n), Some(t)) => Ok((n, t)),
                _ => Err(Refusal::BadTypedData(format!(
                    "a field of {kind} has no name or type"
                ))),
            }
        })
        .collect()
}

fn base_type(kind: &str) -> &str {
    let mut out = kind;
    while let Some(stripped) = out.strip_suffix(']') {
        match stripped.rfind('[') {
            Some(at)
                if stripped
                    .get(at + 1..)
                    .is_some_and(|n| n.bytes().all(|b| b.is_ascii_digit())) =>
            {
                out = stripped.get(..at).unwrap_or(out);
            }
            _ => break,
        }
    }
    out
}

fn dependencies<'a>(
    kind: &'a str,
    types: &'a Types,
    found: &mut Vec<String>,
) -> Result<(), Refusal> {
    let base = base_type(kind);
    if found.iter().any(|f| f == base) || !types.contains_key(base) {
        return Ok(());
    }
    found.push(base.to_owned());
    for (_, field_type) in fields_of(base, types)? {
        dependencies(field_type, types, found)?;
    }
    Ok(())
}

/// viem's `encodeType`: the primary type, then its dependencies sorted.
fn encode_type(primary: &str, types: &Types) -> Result<String, Refusal> {
    let mut deps = Vec::new();
    dependencies(primary, types, &mut deps)?;
    deps.retain(|d| d != primary);
    deps.sort();
    let mut out = String::new();
    for kind in std::iter::once(primary.to_owned()).chain(deps) {
        let fields = fields_of(&kind, types)?;
        out.push_str(&kind);
        out.push('(');
        let parts: Vec<String> = fields.iter().map(|(n, t)| format!("{t} {n}")).collect();
        out.push_str(&parts.join(","));
        out.push(')');
    }
    Ok(out)
}

fn hash_struct(kind: &str, data: &Map<String, Value>, types: &Types) -> Result<[u8; 32], Refusal> {
    Ok(keccak(&[&encode_data(kind, data, types)?]))
}

fn encode_data(kind: &str, data: &Map<String, Value>, types: &Types) -> Result<Vec<u8>, Refusal> {
    let type_hash = keccak(&[encode_type(kind, types)?.as_bytes()]);
    let mut out = type_hash.to_vec();
    for (name, field_type) in fields_of(kind, types)? {
        out.extend_from_slice(&encode_field(field_type, data.get(name), types)?);
    }
    Ok(out)
}

/// One field as its 32-byte word (every EIP-712 field is static once hashed).
fn encode_field(kind: &str, value: Option<&Value>, types: &Types) -> Result<[u8; 32], Refusal> {
    if types.contains_key(kind) {
        let data = value
            .and_then(Value::as_object)
            .ok_or_else(|| Refusal::Unsupported(format!("{kind} value is not an object")))?;
        return hash_struct(kind, data, types);
    }
    if kind == "bytes" {
        let bytes = value
            .and_then(Value::as_str)
            .and_then(parse_hex)
            .ok_or_else(|| Refusal::Unsupported("bytes value is not hex".into()))?;
        return Ok(keccak(&[&bytes]));
    }
    if kind == "string" {
        return match value {
            Some(Value::String(text)) => Ok(keccak(&[text.as_bytes()])),
            // viem's `toHex` on what is not text: a boolean is 0x1 or 0x0, a number its hex (whole bytes).
            Some(Value::Bool(b)) => Ok(keccak(&[&[u8::from(*b)]])),
            Some(Value::Number(n)) => match n.as_u64().filter(|u| *u < (1u64 << 53)) {
                Some(u) => {
                    let bytes = u.to_be_bytes();
                    let first = bytes
                        .iter()
                        .position(|b| *b != 0)
                        .unwrap_or(bytes.len() - 1);
                    Ok(keccak(&[bytes.get(first..).unwrap_or_default()]))
                }
                None => Err(Refusal::Unsupported(
                    "string value is a number this port does not read".into(),
                )),
            },
            _ => Err(Refusal::Unsupported("string value is not text".into())),
        };
    }
    if let Some(stripped) = kind.strip_suffix(']') {
        let at = stripped
            .rfind('[')
            .ok_or_else(|| Refusal::BadTypedData(format!("type {kind}")))?;
        let inner = stripped.get(..at).unwrap_or_default();
        let length = stripped.get(at + 1..).unwrap_or_default();
        let items = value
            .and_then(Value::as_array)
            .ok_or_else(|| Refusal::Unsupported(format!("{kind} value is not a list")))?;
        if !length.is_empty() && length.parse::<usize>().ok() != Some(items.len()) {
            return Err(Refusal::BadTypedData(format!(
                "{kind} holds {} items",
                items.len()
            )));
        }
        let mut words = Vec::with_capacity(items.len() * 32);
        for item in items {
            words.extend_from_slice(&encode_field(inner, Some(item), types)?);
        }
        return Ok(keccak(&[&words]));
    }
    encode_atomic(kind, value)
}

fn encode_atomic(kind: &str, value: Option<&Value>) -> Result<[u8; 32], Refusal> {
    let mut word = [0u8; 32];
    if kind == "bool" {
        match value {
            Some(Value::Bool(b)) => {
                if let Some(last) = word.last_mut() {
                    *last = u8::from(*b);
                }
                return Ok(word);
            }
            _ => {
                return Err(Refusal::Unsupported(
                    "bool value is not true or false".into(),
                ));
            }
        }
    }
    if kind == "address" {
        let text = value
            .and_then(Value::as_str)
            .ok_or_else(|| Refusal::Unsupported("address value is not text".into()))?;
        let bytes = parse_address(text)?;
        word.get_mut(12..)
            .ok_or_else(|| Refusal::Unsupported("word".into()))?
            .copy_from_slice(&bytes);
        return Ok(word);
    }
    if let Some(size) = kind.strip_prefix("bytes") {
        let size: usize = size
            .parse()
            .map_err(|_| Refusal::BadTypedData(format!("type {kind}")))?;
        if !(1..=32).contains(&size) || kind != format!("bytes{size}") {
            return Err(Refusal::BadTypedData(format!("type {kind}")));
        }
        let text = value
            .and_then(Value::as_str)
            .ok_or_else(|| Refusal::Unsupported(format!("{kind} value is not text")))?;
        // viem checks the size on the hex as given (`size` rounds an odd digit count up), then pads it to whole bytes.
        let bytes = parse_hex(text)
            .ok_or_else(|| Refusal::Unsupported(format!("{kind} value is not hex")))?;
        if bytes.len() != size {
            return Err(Refusal::BadTypedData(format!(
                "{kind} value holds {} bytes",
                bytes.len()
            )));
        }
        word.get_mut(..size)
            .ok_or_else(|| Refusal::Unsupported("word".into()))?
            .copy_from_slice(&bytes);
        return Ok(word);
    }
    let (signed, bits) = if let Some(b) = kind.strip_prefix("uint") {
        (false, b)
    } else if let Some(b) = kind.strip_prefix("int") {
        (true, b)
    } else {
        return Err(Refusal::BadTypedData(format!("unknown type {kind}")));
    };
    // viem's `integerRegex`: `u?int` then 8 to 256 in steps of 8, written without a leading zero (a bare `uint` is refused).
    let bits: u32 = match bits {
        "" => return Err(Refusal::BadTypedData(format!("type {kind} has no size"))),
        b if !b.starts_with('0') => b
            .parse()
            .ok()
            .filter(|n| (8..=256).contains(n) && n % 8 == 0)
            .ok_or_else(|| Refusal::BadTypedData(format!("unknown type {kind}")))?,
        _ => return Err(Refusal::BadTypedData(format!("unknown type {kind}"))),
    };
    let number = integer_value(kind, value)?;
    if !signed && number < 0 {
        return Err(Refusal::BadTypedData(format!("{kind} value is negative")));
    }
    if bits < 128 {
        let limit = if signed {
            1i128 << (bits - 1)
        } else {
            1i128 << bits
        };
        if (signed && (number >= limit || number < -limit)) || (!signed && number >= limit) {
            return Err(Refusal::BadTypedData(format!("{kind} value out of range")));
        }
    }
    let fill = if number < 0 { 0xff } else { 0x00 };
    word = [fill; 32];
    let low = number.to_be_bytes();
    word.get_mut(16..)
        .ok_or_else(|| Refusal::Unsupported("word".into()))?
        .copy_from_slice(&low);
    Ok(word)
}

/// The integer viem encodes: a JSON integer in JavaScript's safe range, or text `BigInt` reads (decimal, or `0x` hex;
/// blank is 0). Anything wider than 127 bits, a fraction, or an unsafe JSON number is not read here.
fn integer_value(kind: &str, value: Option<&Value>) -> Result<i128, Refusal> {
    const SAFE: i128 = (1i128 << 53) - 1;
    let wide = || Refusal::Unsupported(format!("{kind} value is not an integer this port reads"));
    match value {
        Some(Value::Number(n)) => {
            let number = n
                .as_i64()
                .map(i128::from)
                .or_else(|| n.as_u64().map(i128::from))
                .ok_or_else(wide)?;
            if !(-SAFE..=SAFE).contains(&number) {
                Err(wide())
            } else {
                Ok(number)
            }
        }
        Some(Value::String(text)) => {
            let text = text.trim_matches(|c: char| c.is_whitespace());
            if text.is_empty() {
                return Ok(0);
            }
            if let Some(hex) = text.strip_prefix("0x").or_else(|| text.strip_prefix("0X")) {
                if hex.is_empty() || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
                    return Err(Refusal::BadTypedData(format!(
                        "{kind} value is not an integer"
                    )));
                }
                return i128::from_str_radix(hex, 16).map_err(|_| wide());
            }
            let (negative, digits) = match text.strip_prefix('-') {
                Some(d) => (true, d),
                None => (false, text.strip_prefix('+').unwrap_or(text)),
            };
            if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
                return Err(Refusal::BadTypedData(format!(
                    "{kind} value is not an integer"
                )));
            }
            let magnitude: i128 = digits.parse().map_err(|_| wide())?;
            Ok(if negative { -magnitude } else { magnitude })
        }
        _ => Err(Refusal::Unsupported(format!(
            "{kind} value is not an integer"
        ))),
    }
}

/// viem's `isAddress` (strict): 20 bytes of hex, all lowercase or exactly its EIP-55 checksum.
fn parse_address(text: &str) -> Result<[u8; 20], Refusal> {
    let digits = text
        .strip_prefix("0x")
        .filter(|d| d.len() == 40 && d.bytes().all(|b| b.is_ascii_hexdigit()));
    let digits = digits.ok_or_else(|| Refusal::BadTypedData(format!("not an address: {text}")))?;
    let lower = digits.to_ascii_lowercase();
    if lower != digits && checksum(&lower) != digits {
        return Err(Refusal::BadTypedData(format!(
            "bad address checksum: {text}"
        )));
    }
    let bytes =
        parse_hex(&format!("0x{lower}")).ok_or_else(|| Refusal::BadTypedData("address".into()))?;
    bytes
        .try_into()
        .map_err(|_| Refusal::BadTypedData("address".into()))
}

/// EIP-55 mixed case of a lowercase 40-digit address.
fn checksum(lower: &str) -> String {
    let hash = keccak(&[lower.as_bytes()]);
    lower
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
        .collect()
}

/// viem's `recoverAddress` on 65 signature bytes (`r ‖ s ‖ v`, `v` in 0, 1, 27 or 28), lowercased.
pub fn recover_address(digest: &[u8; 32], signature: &str) -> Result<String, Refusal> {
    // viem: the hex as given must measure 65 bytes (an odd digit count rounds up); `r ‖ s` are its first 128 digits and
    // `v` whatever digits follow (one or two).
    let digits = signature
        .strip_prefix("0x")
        .filter(|d| d.bytes().all(|b| b.is_ascii_hexdigit()));
    let digits = digits.ok_or_else(|| Refusal::BadSignature("not hex".into()))?;
    if digits.len() != 129 && digits.len() != 130 {
        return Err(Refusal::BadSignature("invalid signature length".into()));
    }
    let rs = parse_hex(&format!("0x{}", digits.get(..128).unwrap_or_default()))
        .ok_or_else(|| Refusal::BadSignature("not hex".into()))?;
    let v = u8::from_str_radix(digits.get(128..).unwrap_or_default(), 16)
        .map_err(|_| Refusal::BadSignature("not hex".into()))?;
    let parity = match v {
        0 | 27 => false,
        1 | 28 => true,
        _ => return Err(Refusal::BadSignature("invalid yParityOrV value".into())),
    };
    let signature = Signature::from_slice(&rs)
        .map_err(|_| Refusal::BadSignature("r or s out of range".into()))?;
    let key =
        VerifyingKey::recover_from_prehash(digest, &signature, RecoveryId::new(parity, false))
            .map_err(|_| Refusal::BadSignature("no point recovers".into()))?;
    let point = key.to_sec1_point(false);
    let public = point
        .as_bytes()
        .get(1..)
        .ok_or_else(|| Refusal::BadSignature("public key".into()))?;
    let hash = keccak(&[public]);
    Ok(to_hex(hash.get(12..).unwrap_or_default()))
}
