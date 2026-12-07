//! Every file or folder the README names exists. The TypeScript service was deleted (#9811), and the README kept
//! naming its files and the tests that once held the fixtures fresh, so it told a reader to open, run or trust what is
//! gone (#11686). A backticked word that looks like a path must resolve: from this crate, from the repository root, or,
//! for a bare file name (`desk.rs`), as a file somewhere in this crate. Routes (`/health`) and commands are not paths.

use std::path::{Path, PathBuf};

fn looks_like_path(w: &str) -> bool {
    const EXT: [&str; 8] = [
        ".rs", ".ts", ".tsx", ".mjs", ".json", ".md", ".toml", ".sql",
    ];
    !w.starts_with('/')
        && !w.contains(' ')
        && !w.contains("::")
        && (w.contains('/') || EXT.iter().any(|e| w.ends_with(e)))
}

fn files(dir: &Path, out: &mut Vec<PathBuf>) {
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let p = e.path();
        if p.file_name().is_some_and(|n| n == "target") {
            continue;
        }
        out.push(p.clone());
        if p.is_dir() {
            files(&p, out);
        }
    }
}

/// The backticked words in `text` that name a path and resolve nowhere.
fn missing(text: &str, krate: &Path, root: &Path, all: &[PathBuf]) -> Vec<String> {
    let mut gone: Vec<String> = text
        .split('`')
        .skip(1)
        .step_by(2)
        .filter(|w| looks_like_path(w))
        .filter(|w| {
            let p = w.trim_end_matches('/');
            let found = krate.join(p).exists()
                || root.join(p).exists()
                || (!p.contains('/') && all.iter().any(|f| f.file_name().is_some_and(|n| n == p)));
            !found
        })
        .map(str::to_owned)
        .collect();
    gone.sort();
    gone.dedup();
    gone
}

fn tree() -> (PathBuf, PathBuf, Vec<PathBuf>) {
    let krate = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let root = krate.join("../..");
    let mut all = Vec::new();
    files(&krate, &mut all);
    (krate, root, all)
}

#[test]
fn readme_names_only_paths_that_exist() {
    let (krate, root, all) = tree();
    let readme = std::fs::read_to_string(krate.join("README.md")).expect("README.md");
    let gone = missing(&readme, &krate, &root, &all);
    assert!(
        gone.is_empty(),
        "README.md names {} paths that do not exist: {gone:?}. Name the file that holds it now; the deleted TypeScript \
         service's files are in git history, and each ported test's doc comment names its source",
        gone.len()
    );
}

#[test]
fn the_check_refuses_11686s_paths_and_passes_real_ones() {
    let (krate, root, all) = tree();
    let text = "`own/routes.ts`, `services/svc-agents/src/factories-rust.test.ts`, `tests/nats_consume.rs`, \
                `src/door/`, `desk.rs`, `crates/service-kit/tests/nats_consume.rs`, `/health`, `svc-agents migrate`";
    assert_eq!(
        missing(text, &krate, &root, &all),
        [
            "own/routes.ts",
            "services/svc-agents/src/factories-rust.test.ts",
            "tests/nats_consume.rs"
        ]
    );
}
