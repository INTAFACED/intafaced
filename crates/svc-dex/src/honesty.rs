//! What the door says about itself (`quote/door-honesty.ts`): it holds no balance, whether the custodial internal book
//! is in the venue set, whether an AMM or an external venue is wired, and that ranking is not a best-execution claim.
//! svc-dex never claims best execution, so `bestEx` is always `{ ok: true, claimed: false }` (`refuseBestExClaim`).

use service_kit::json::Json;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Door {
    pub internal_book_enabled: bool,
    pub amm_venue_wired: bool,
    pub external_venue_wired: bool,
    /// Set only by a quote: whether the internal book priced this one.
    pub internal_book_priced: Option<bool>,
}

/// `dexDoorHonesty(opts)`'s fields, in order.
pub fn fields(d: Door) -> Vec<(String, Json)> {
    let internal = if d.internal_book_enabled {
        let mut f = vec![("enabled".to_owned(), Json::Bool(true))];
        if let Some(priced) = d.internal_book_priced {
            f.push(("priced".to_owned(), Json::Bool(priced)));
        }
        f.push(("custodial".to_owned(), Json::Bool(true)));
        f.push(("plane".to_owned(), Json::str("fiat")));
        f.push(("venueKind".to_owned(), Json::str("internal")));
        f.push(("amm".to_owned(), Json::Bool(false)));
        Json::Object(f)
    } else {
        Json::obj([("enabled", Json::Bool(false)), ("amm", Json::Bool(false))])
    };
    vec![
        ("serviceHoldsBalances".to_owned(), Json::Bool(false)),
        ("internalBook".to_owned(), internal),
        ("ammVenueWired".to_owned(), Json::Bool(d.amm_venue_wired)),
        (
            "externalVenueWired".to_owned(),
            Json::Bool(d.external_venue_wired),
        ),
        (
            "bestEx".to_owned(),
            Json::obj([("ok", Json::Bool(true)), ("claimed", Json::Bool(false))]),
        ),
    ]
}

/// `dexHealthHonesty`: `{ ok: true, service: 'svc-dex', ...door }`.
pub fn health(d: Door) -> Json {
    let mut f = vec![
        ("ok".to_owned(), Json::Bool(true)),
        ("service".to_owned(), Json::str("svc-dex")),
    ];
    f.extend(fields(d));
    Json::Object(f)
}

/// `dexReadyHonesty`: `{ ready: true, ...door }`.
pub fn ready(d: Door) -> Json {
    let mut f = vec![("ready".to_owned(), Json::Bool(true))];
    f.extend(fields(d));
    Json::Object(f)
}
