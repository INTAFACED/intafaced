use std::io::Write;

use service_kit::migrate::Migrations;

pub const FILES: [(&str, &str); 1] = [(
    "20261024150000_pnl_settings.sql",
    include_str!("../../migrations/20261024150000_pnl_settings.sql"),
)];

pub const DEFAULT_URL: &str = "postgres://svc_tax:svc_tax@localhost:5433/intafaced";

pub const MIGRATIONS: Migrations = Migrations {
    schema: "tax",
    files: &FILES,
    default_url: DEFAULT_URL,
};

pub fn run(url: &str, out: &mut impl Write) -> Result<(), String> {
    MIGRATIONS.run(url, false, out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_built_in_files_are_the_directory_on_disk() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations");
        let mut on_disk: Vec<String> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .filter(|n| n.ends_with(".sql"))
            .collect();
        on_disk.sort();
        let mut built: Vec<String> = FILES.iter().map(|(n, _)| (*n).to_owned()).collect();
        built.sort();
        assert_eq!(
            built, on_disk,
            "a migration on disk is not in FILES (or the reverse)"
        );
    }
}
