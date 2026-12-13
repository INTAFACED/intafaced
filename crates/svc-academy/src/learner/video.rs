use super::sql::Pool;

use super::sql;
use crate::authoring::storage::Storage;
use crate::authoring::{tracks, video as library};
use crate::errors::Refusal;
use crate::ports::Ports;

pub fn require_spine_item(slug: &str) -> Result<&'static library::Entry, Refusal> {
    library::require_spine_item(slug, &library::SPINE)
}

pub fn item_video(pool: &Pool, item_slug: &str) -> Result<Option<String>, Refusal> {
    sql::on_pool(pool, |c| tracks::item_video(c, item_slug))
}

pub fn items_with_video(pool: &Pool, video_slug: &str) -> Result<Vec<String>, Refusal> {
    sql::on_pool(pool, |c| tracks::items_with_video(c, video_slug))
}

pub fn assert_entitled(
    ports: &Ports,
    storage: Option<&Storage>,
    gate: &library::Gate,
    user_id: &str,
    tier: &str,
) -> Result<(), Refusal> {
    library::Library {
        storage,
        gate,
        stake: ports.stake.as_ref(),
    }
    .entitle(&library::Caller { user_id, tier })
    .map(|_| ())
}
