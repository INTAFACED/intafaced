//! `url_field` is `z.string().url()`: zod 4.6.7 trims the value, checks it, and hands on the trimmed value with its tabs
//! and newlines stripped (`zod/v4/core/schemas.js`, `$ZodURL`). A padded `OTEL_EXPORTER_OTLP_ENDPOINT` that passed the
//! check but kept its padding broke every export once `/v1/traces` was appended (#10068).

use std::collections::BTreeMap;

use service_kit::env::{Fields, otel, url_field};

#[test]
fn url_field_returns_the_value_trimmed_and_stripped_as_zod_does() {
    assert_eq!(
        url_field("  http://localhost:4318\n"),
        Ok("http://localhost:4318".to_owned())
    );
    assert_eq!(
        url_field("\u{a0}http://col\tlector:4318/\u{feff}"),
        Ok("http://collector:4318/".to_owned())
    );
    assert_eq!(url_field("   "), Err("Invalid URL".to_owned()));
}

#[test]
fn a_padded_otlp_endpoint_reaches_telemetry_trimmed() {
    let input = BTreeMap::from([(
        "OTEL_EXPORTER_OTLP_ENDPOINT".to_owned(),
        " http://collector:4318/ ".to_owned(),
    )]);
    let mut fields = Fields::new(&input);
    let env = otel(&mut fields);
    assert_eq!(fields.finish(), Ok(()));
    assert_eq!(env.endpoint, "http://collector:4318/");
}
