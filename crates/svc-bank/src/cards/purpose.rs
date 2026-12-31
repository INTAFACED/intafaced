use super::{Card, core::opt_text};
use crate::{errors::Refusal, partner::refuse};
use service_kit::schema::Value;

#[derive(Default)]
pub(super) struct Purpose<'a> {
    pub name: Option<&'a str>,
    pub merchant: Option<&'a str>,
    pub category: Option<&'a str>,
    pub design: Option<&'a str>,
    pub replaces: Option<&'a str>,
}

impl<'a> Purpose<'a> {
    pub fn read(input: &'a Value) -> Result<Self, Refusal> {
        let p = Self {
            name: opt_text(input, "purpose"),
            merchant: opt_text(input, "onlyMerchant"),
            category: opt_text(input, "onlyCategory"),
            design: opt_text(input, "designId"),
            replaces: opt_text(input, "replacesCardId"),
        };
        if [p.name, p.merchant]
            .into_iter()
            .flatten()
            .any(|s| s.trim() != s || s.is_empty() || s.chars().any(char::is_control))
            || p.name.is_some_and(|s| s.chars().count() > 48)
            || p.merchant.is_some_and(|s| s.chars().count() > 96)
            || p.category
                .is_some_and(|s| s.len() != 4 || !s.bytes().all(|b| b.is_ascii_digit()))
            || p.design
                .is_some_and(|s| !matches!(s, "dragon" | "tiger" | "wolf"))
        {
            return Err(refuse(
                "bank.card_limit_exceeded",
                "Check the card name, shop and four-digit shop category.",
            ));
        }
        Ok(p)
    }

    pub fn bind(&self, fields: &mut Vec<(String, String)>) {
        for (key, value) in [
            ("purpose", self.name),
            ("onlyMerchant", self.merchant),
            ("onlyCategory", self.category),
            ("designId", self.design),
            ("replacesCardId", self.replaces),
        ] {
            if let Some(s) = value {
                fields.push((key.to_owned(), s.to_owned()));
            }
        }
    }
}

impl Card {
    pub fn shop_refusal(
        &self,
        merchant: Option<&str>,
        category: Option<&str>,
    ) -> Option<&'static str> {
        if self
            .only_merchant
            .as_deref()
            .is_some_and(|s| Some(s) != merchant)
        {
            return Some("bank.card_wrong_merchant");
        }
        if self
            .only_category
            .as_deref()
            .is_some_and(|s| Some(s) != category)
        {
            return Some("bank.card_wrong_category");
        }
        None
    }
}
