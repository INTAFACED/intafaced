use service_kit::json::Json;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Door {
    pub amm_venue_wired: bool,
    pub external_venue_wired: bool,
}

pub fn fields(d: Door) -> Vec<(String, Json)> {
    vec![
        ("serviceHoldsBalances".to_owned(), Json::Bool(false)),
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

pub fn health(d: Door) -> Json {
    let mut f = vec![
        ("ok".to_owned(), Json::Bool(true)),
        ("service".to_owned(), Json::str("svc-dex")),
    ];
    f.extend(fields(d));
    Json::Object(f)
}

pub fn ready(d: Door) -> Json {
    let mut f = vec![("ready".to_owned(), Json::Bool(true))];
    f.extend(fields(d));
    Json::Object(f)
}
