//! The words a durable snapshot is written in (#11465): every amount a decimal string, every count a decimal string,
//! every absent value `null`, and a pair a two-item list. Each book part writes its own state with these and reads it
//! back with [`D`], so a book restored from a snapshot is the book that wrote it, field for field.

use service_kit::json::Json;
use service_kit::money::{Amount, format_amount, parse_amount};

use super::order_book::StateError;

pub(crate) fn amt(a: Amount) -> Json {
    Json::str(format_amount(a))
}

pub(crate) fn opt_amt(a: Option<Amount>) -> Json {
    a.map_or(Json::Null, amt)
}

pub(crate) fn num(n: u64) -> Json {
    Json::str(n.to_string())
}

pub(crate) fn text(s: &str) -> Json {
    Json::str(s)
}

pub(crate) fn opt_text(s: Option<&String>) -> Json {
    s.map_or(Json::Null, |s| Json::str(s.clone()))
}

pub(crate) fn pair(a: Json, b: Json) -> Json {
    Json::Array(vec![a, b])
}

pub(crate) fn list<T>(items: impl IntoIterator<Item = T>, f: impl Fn(T) -> Json) -> Json {
    Json::Array(items.into_iter().map(f).collect())
}

/// Reads one value of a snapshot; each miss names what it expected.
#[derive(Clone, Copy)]
pub(crate) struct D<'a>(pub &'a Json);

fn miss(what: &str) -> StateError {
    StateError(format!("snapshot: {what}"))
}

impl<'a> D<'a> {
    pub(crate) fn at(self, key: &str) -> Result<D<'a>, StateError> {
        self.0
            .get(key)
            .map(D)
            .ok_or_else(|| miss(&format!("{key} is missing")))
    }

    pub(crate) fn text(self) -> Result<String, StateError> {
        match self.0 {
            Json::String(s) => Ok(s.clone()),
            _ => Err(miss("a value is not text")),
        }
    }

    pub(crate) fn opt_text(self) -> Result<Option<String>, StateError> {
        match self.0 {
            Json::Null => Ok(None),
            _ => self.text().map(Some),
        }
    }

    pub(crate) fn amt(self) -> Result<Amount, StateError> {
        parse_amount(&self.text()?).map_err(|e| miss(&e))
    }

    pub(crate) fn opt_amt(self) -> Result<Option<Amount>, StateError> {
        match self.0 {
            Json::Null => Ok(None),
            _ => self.amt().map(Some),
        }
    }

    pub(crate) fn num(self) -> Result<u64, StateError> {
        self.text()?
            .parse::<u64>()
            .map_err(|_| miss("a count is not a whole number"))
    }

    pub(crate) fn flag(self) -> Result<bool, StateError> {
        match self.0 {
            Json::Bool(b) => Ok(*b),
            _ => Err(miss("a flag is not true or false")),
        }
    }

    pub(crate) fn items(self) -> Result<Vec<D<'a>>, StateError> {
        match self.0 {
            Json::Array(items) => Ok(items.iter().map(D).collect()),
            _ => Err(miss("a value is not a list")),
        }
    }

    /// A two-item list.
    pub(crate) fn pair(self) -> Result<(D<'a>, D<'a>), StateError> {
        match self.0 {
            Json::Array(items) => match items.as_slice() {
                [a, b] => Ok((D(a), D(b))),
                _ => Err(miss("a value is not a pair")),
            },
            _ => Err(miss("a value is not a pair")),
        }
    }
}
