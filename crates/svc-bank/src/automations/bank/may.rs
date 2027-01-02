//! Who may do what at a shop's till. Each call of a till has its one line here, and one without a line doesn't compile.
use crate::door::calls::CALLS;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Role {
    Cashier,
    Manager,
    Owner,
}
impl Role {
    /// Of somebody who works here, as the database has it. None: a word that nobody knows, and then they are nobody here.
    pub fn of(word: &str) -> Option<Role> {
        match word {
            "cashier" => Some(Role::Cashier),
            "manager" => Some(Role::Manager),
            _ => None,
        }
    }
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum May {
    No,
    /// Of a cashier only what they sold themselves. A manager lets only cashiers go, and gives back only within the owner's limits (`gives.rs`).
    Part,
    All,
}
use May::{All, No, Part};

struct Line(&'static str, [May; 3]);
/// A cashier, a manager, the owner.
#[rustfmt::skip]
const WHO: [Line; 22] = [
    Line("bankPay.till",       [All,  All,  All]),
    Line("bankPay.tillCash",   [All,  All,  All]),
    Line("bankPay.tillDrawer", [All,  All,  All]),
    Line("bankPay.tillCount",  [All,  All,  All]),
    Line("bankPay.tillSales",  [Part, All,  All]),
    Line("bankPay.tillVoid",   [Part, All,  All]),
    // The owner gives back without asking anybody.
    Line("bankPay.tillAsk",    [Part, All,  No]),
    Line("bankPay.tillAskNo",  [No,   All,  All]),
    Line("bankPay.tillRefund", [No,   Part, All]),
    Line("bankPay.tillClose",  [No,   All,  All]),
    Line("bankPay.tillDays",   [No,   All,  All]),
    Line("bankPay.tillBook",   [No,   All,  All]),
    Line("bankPay.tillFire",   [No,   Part, All]),
    Line("bankPay.tillHire",   [No,   No,   All]),
    Line("bankPay.tillRole",   [No,   No,   All]),
    Line("bankPay.tillLimits", [No,   No,   All]),
    Line("bankPay.tillShop",   [No,   No,   All]),
    Line("bankPay.tillGuests", [No,   No,   All]),
    Line("bankPay.tillOffer",  [No,   No,   All]),
    // About nobody's till yet, or not any more, and Home reads what waits in the caller's own shops.
    Line("bankPay.tillEnter",  [All,  All,  All]),
    Line("bankPay.tillLeave",  [All,  All,  All]),
    Line("bankPay.tillAsks",   [All,  All,  All]),
];

pub(super) fn may(role: Role, path: &str) -> May {
    let line = WHO.iter().find(|one| one.0 == path);
    line.map_or(No, |Line(_, [cashier, manager, owner])| match role {
        Role::Cashier => *cashier,
        Role::Manager => *manager,
        Role::Owner => *owner,
    })
}

const fn begins(text: &str, with: &str) -> bool {
    let (mut text, mut with) = (text.as_bytes(), with.as_bytes());
    while let [next, rest @ ..] = with {
        let [first, more @ ..] = text else {
            return false;
        };
        if *first != *next {
            return false;
        }
        (text, with) = (more, rest);
    }
    true
}
const _: () = {
    let (mut calls, mut of_till): (&[_], _) = (&CALLS, 0);
    while let [call, rest @ ..] = calls {
        if begins(call.path, "bankPay.till") {
            let (mut who, mut lines): (&[Line], _) = (&WHO, 0);
            while let [Line(path, _), more @ ..] = who {
                if path.len() == call.path.len() && begins(call.path, path) {
                    lines += 1;
                }
                who = more;
            }
            assert!(lines == 1, "a call of the till needs its one line in WHO");
            of_till += 1;
        }
        calls = rest;
    }
    assert!(of_till == WHO.len(), "a line in WHO names no call");
};

#[cfg(test)]
mod tests {
    use super::{May, Role, may};

    // Catches: a word in the database that nobody knows and that passes for a cashier, and a call nobody has thought about.
    #[test]
    fn whoever_or_whatever_has_no_line_may_nothing() {
        assert_eq!(Role::of("cashier"), Some(Role::Cashier));
        assert_eq!(Role::of("manager"), Some(Role::Manager));
        for word in ["", "owner", "Manager", "supervisor"] {
            assert_eq!(Role::of(word), None, "{word}");
        }
        for role in [Role::Cashier, Role::Manager, Role::Owner] {
            assert_eq!(may(role, "bankPay.tillNew"), May::No);
        }
    }
}
