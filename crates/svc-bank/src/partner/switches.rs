use std::collections::{BTreeMap, HashMap};

use service_kit::json::Json;
use service_kit::schema::Value;

pub const MAX_PEOPLE: usize = 10_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Switches {
    pub not_offered: Vec<String>,
    pub fee: String,
    pub reserve: String,
    pub down: bool,
    pub figures: String,
    pub ramp_quote: String,
    pub ramp_fee: String,
    pub custody: String,
    pub next_reply: String,
    pub card_hold: String,
    pub card_decline: String,
    pub account_details: String,
    pub purchase_holds: String,
    pub purchase_hold: String,
    pub bank_rail: String,
    pub holder_name: Option<String>,
    pub pay_in: String,
}

impl Switches {
    pub fn off() -> Switches {
        let s = |v: &str| v.to_owned();
        Switches {
            not_offered: Vec::new(),
            fee: s("known"),
            reserve: s("none"),
            down: false,
            figures: s("live"),
            ramp_quote: s("live"),
            ramp_fee: s("known"),
            custody: s("on"),
            next_reply: s("answered"),
            card_hold: s("live"),
            card_decline: s("none"),
            account_details: s("none"),
            purchase_holds: s("reported"),
            purchase_hold: s("live"),
            bank_rail: s("none"),
            holder_name: None,
            pay_in: s("answered"),
        }
    }

    pub fn with(&self, change: &Value) -> Switches {
        let mut next = self.clone();
        let text = |key: &str, into: &mut String| {
            if let Some(v) = change.get(key).as_str() {
                v.clone_into(into);
            }
        };
        let maybe = |key: &str, into: &mut Option<String>| match change.get(key) {
            Value::Null => *into = None,
            v => {
                if let Some(s) = v.as_str() {
                    *into = Some(s.to_owned());
                }
            }
        };
        if let Some(list) = change.get("notOffered").as_array() {
            let mut seen: Vec<String> = Vec::new();
            for f in list.iter().filter_map(Value::as_str) {
                if !seen.iter().any(|s| s == f) {
                    seen.push(f.to_owned());
                }
            }
            next.not_offered = seen;
        }
        text("fee", &mut next.fee);
        text("reserve", &mut next.reserve);
        if let Value::Bool(b) = change.get("down") {
            next.down = *b;
        }
        text("figures", &mut next.figures);
        text("rampQuote", &mut next.ramp_quote);
        text("rampFee", &mut next.ramp_fee);
        text("custody", &mut next.custody);
        text("nextReply", &mut next.next_reply);
        text("cardHold", &mut next.card_hold);
        text("cardDecline", &mut next.card_decline);
        text("accountDetails", &mut next.account_details);
        text("purchaseHolds", &mut next.purchase_holds);
        text("purchaseHold", &mut next.purchase_hold);
        text("bankRail", &mut next.bank_rail);
        maybe("holderName", &mut next.holder_name);
        text("payIn", &mut next.pay_in);
        next
    }

    pub fn fields(&self) -> Vec<(String, Json)> {
        let s = |v: &str| Json::str(v);
        let opt = |v: &Option<String>| v.as_deref().map_or(Json::Null, Json::str);
        vec![
            (
                "notOffered".to_owned(),
                Json::Array(self.not_offered.iter().map(Json::str).collect()),
            ),
            ("fee".to_owned(), s(&self.fee)),
            ("reserve".to_owned(), s(&self.reserve)),
            ("down".to_owned(), Json::Bool(self.down)),
            ("figures".to_owned(), s(&self.figures)),
            ("rampQuote".to_owned(), s(&self.ramp_quote)),
            ("rampFee".to_owned(), s(&self.ramp_fee)),
            ("custody".to_owned(), s(&self.custody)),
            ("nextReply".to_owned(), s(&self.next_reply)),
            ("cardHold".to_owned(), s(&self.card_hold)),
            ("cardDecline".to_owned(), s(&self.card_decline)),
            ("accountDetails".to_owned(), s(&self.account_details)),
            ("purchaseHolds".to_owned(), s(&self.purchase_holds)),
            ("purchaseHold".to_owned(), s(&self.purchase_hold)),
            ("bankRail".to_owned(), s(&self.bank_rail)),
            ("holderName".to_owned(), opt(&self.holder_name)),
            ("payIn".to_owned(), s(&self.pay_in)),
        ]
    }
}

#[derive(Debug, Default)]
pub struct Board {
    kept: HashMap<String, (u64, Switches)>,
    order: BTreeMap<u64, String>,
    seq: u64,
}

impl Board {
    pub fn knows(&self, user_id: &str) -> bool {
        self.kept.contains_key(user_id)
    }

    pub fn get(&self, user_id: &str) -> Switches {
        self.kept
            .get(user_id)
            .map_or_else(Switches::off, |(_, s)| s.clone())
    }

    pub fn read<T>(&self, user_id: &str, f: impl FnOnce(&Switches) -> T) -> T {
        match self.kept.get(user_id) {
            Some((_, s)) => f(s),
            None => f(&Switches::off()),
        }
    }

    pub fn set(&mut self, user_id: &str, next: Switches) -> Switches {
        if let Some((at, _)) = self.kept.remove(user_id) {
            self.order.remove(&at);
        }
        self.seq = self.seq.saturating_add(1);
        self.order.insert(self.seq, user_id.to_owned());
        self.kept
            .insert(user_id.to_owned(), (self.seq, next.clone()));
        if self.kept.len() > MAX_PEOPLE
            && let Some((_, oldest)) = self.order.pop_first()
        {
            self.kept.remove(&oldest);
        }
        next
    }
}
