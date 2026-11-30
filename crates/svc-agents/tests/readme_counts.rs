//! The README keeps no hand count of the migrations: `src/migrate.rs` lists them, and a count
//! written beside it went stale with the next migration (#11684).

#[test]
fn readme_states_no_migration_count() {
    let readme = include_str!("../README.md");
    let words: Vec<&str> = readme.split_whitespace().collect();
    let stale: Vec<String> = words
        .windows(2)
        .filter(|w| {
            let n = w[0].trim_start_matches(['(', '`']);
            !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()) && w[1].starts_with("migration")
        })
        .map(|w| w.join(" "))
        .collect();
    assert!(
        stale.is_empty(),
        "README.md counts the migrations by hand ({stale:?}); name `src/migrate.rs`, which lists them, instead"
    );
}
