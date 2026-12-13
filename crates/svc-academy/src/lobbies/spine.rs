use crate::curriculum::spine::{self, Item};

pub type Summary = Item;

pub fn list() -> Vec<&'static Summary> {
    spine::list(None, None)
}

pub fn size() -> usize {
    spine::spine().items.len()
}

pub fn has_slug(slug: &str) -> bool {
    spine::has(slug)
}

pub fn summary(slug: &str) -> Option<&'static Summary> {
    spine::get(slug)
}
