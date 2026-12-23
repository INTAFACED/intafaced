//! `GET /ready` (`ready-honesty.ts`): the process is up, and whether the counsel map names any
//! region. JSON that is set is not a map: blank, `{}` and `[]` are unmapped. No `jurisdictionMapped` boolean, and no
//! custodial stamp: liveness is not a certified non-custodial plane.

use crate::json::Json;
use crate::tax::{TAX_JURISDICTION_UNMAPPED, parse_map};

pub fn jurisdiction(raw: &str) -> Json {
    let mut regions = parse_map(raw).unwrap_or_default();
    regions.sort();
    regions.dedup();
    if regions.is_empty() {
        return Json::obj([
            ("status", Json::str("unmapped")),
            ("code", Json::str(TAX_JURISDICTION_UNMAPPED)),
            ("regionCount", Json::int(0)),
        ]);
    }
    Json::obj([
        ("status", Json::str("mapped")),
        (
            "regionCount",
            Json::int(i64::try_from(regions.len()).unwrap_or(i64::MAX)),
        ),
    ])
}

pub fn ready(raw: &str) -> Json {
    Json::obj([
        ("ready", Json::Bool(true)),
        ("jurisdiction", jurisdiction(raw)),
    ])
}
