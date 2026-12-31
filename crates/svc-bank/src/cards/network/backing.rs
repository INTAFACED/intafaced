//! Preserve the unspent part of each network reservation under its own key.
//! A restart must never turn another purchase's money into this one's backing.
use crate::partner::{AccountRef, Book, card_holds_account};
use service_kit::money::Amount;
use std::collections::BTreeMap;

const PREFIX: &str = "card.partner.notice:";
pub(crate) fn hold_key(id: &str) -> String {
    format!("{PREFIX}{id}:{id}:card_hold")
}
pub(crate) fn valid_key(key: &str) -> bool {
    key.strip_prefix(PREFIX)
        .and_then(|s| s.split_once(':'))
        .is_some_and(|(id, _)| {
            !id.is_empty()
                && id.len() <= 96
                && id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
                && hold_key(id) == key
        })
}
pub(crate) fn open(book: &Book, user: &str, asset: &str) -> BTreeMap<String, Amount> {
    let mut pending = BTreeMap::new();
    let main = AccountRef::main(user, asset);
    let holds = card_holds_account(asset);
    for entry in book.person(user) {
        let Some((purchase, _)) = entry
            .key
            .strip_prefix(PREFIX)
            .and_then(|s| s.split_once(':'))
        else {
            continue;
        };
        let key = hold_key(purchase);
        if entry.key == key && entry.from == main && entry.to == holds {
            pending.insert(key, entry.amount);
        } else if entry.from == holds
            && let Some(amount) = pending.get_mut(&key)
        {
            *amount = amount.checked_sub(entry.amount).unwrap_or(Amount::ZERO);
        }
    }
    pending.retain(|_, a| *a > Amount::ZERO);
    pending
}

pub(crate) fn covers(book: &Book, user: &str, asset: &str, purchase: &str, amount: Amount) -> bool {
    book.amount(&card_holds_account(asset)) >= amount
        && open(book, user, asset).get(&hold_key(purchase)) == Some(&amount)
}
