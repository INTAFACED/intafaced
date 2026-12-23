use crate::errors::Refusal;
use crate::partner::refuse;

const ANY_NETWORK: &str = "*";

fn is_evm(r: &str) -> bool {
    let t = service_kit::money::js_trim(r);
    t.len() == 42 && t.starts_with("0x") && t.bytes().skip(2).all(|b| b.is_ascii_hexdigit())
}

fn address_key(r: &str) -> String {
    let t = service_kit::money::js_trim(r);
    if is_evm(t) {
        t.to_lowercase()
    } else {
        t.to_owned()
    }
}

fn network_key(n: &str) -> Option<String> {
    let t = service_kit::money::js_trim(n);
    if t == ANY_NETWORK {
        return Some(ANY_NETWORK.to_owned());
    }
    let key = t.to_lowercase();
    let ok = (1..=32).contains(&key.len())
        && key
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-');
    ok.then_some(key)
}

pub fn read_list(raw: Option<&str>) -> Option<Vec<(String, String)>> {
    let raw = raw?;
    if service_kit::money::js_trim(raw).is_empty() {
        return None;
    }
    let mut entries = Vec::new();
    for part in raw.split(',') {
        let (network, r) = part.split_once(':')?;
        let r = service_kit::money::js_trim(r);
        if r.is_empty() {
            return None;
        }
        entries.push((network_key(network)?, address_key(r)));
    }
    Some(entries)
}

pub fn screen_wallet(raw: Option<&str>, address: &str) -> Result<(), Refusal> {
    let Some(list) = read_list(raw) else {
        return Err(refuse(
            "bank.destination_sanctions_unset",
            "The destination sanctions list is not set, so no address can be screened, saved or sent to. Nothing was saved or sent",
        ));
    };
    let key = address_key(address);
    if list.iter().any(|(_, r)| *r == key) {
        return Err(refuse(
            "bank.destination_sanctions_listed",
            "This address is on the sanctions list, so it cannot be saved or sent to. Nothing was saved or sent",
        ));
    }
    Ok(())
}
