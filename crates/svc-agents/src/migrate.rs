use std::io::Write;

use service_kit::migrate::Migrations;

pub const FILES: [(&str, &str); 2] = [
    (
        "20261213020000_own_agent_pause.sql",
        include_str!("../migrations/20261213020000_own_agent_pause.sql"),
    ),
    (
        "20261223140000_own_agent_last_cap.sql",
        include_str!("../migrations/20261223140000_own_agent_last_cap.sql"),
    ),
];

pub const DEFAULT_URL: &str = "postgres://svc_agents:svc_agents@localhost:5433/intafaced";

pub const MIGRATIONS: Migrations = Migrations {
    schema: "agents",
    files: &FILES,
    default_url: DEFAULT_URL,
};

pub fn run(url: &str, out: &mut impl Write) -> Result<(), String> {
    MIGRATIONS.run(url, out)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test: a failure is the point")]
    use super::*;

    #[test]
    fn the_built_in_files_are_the_directory_on_disk() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations");
        let mut on_disk: Vec<String> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        on_disk.sort();
        let built: Vec<String> = FILES.iter().map(|(n, _)| (*n).to_owned()).collect();
        assert_eq!(
            built, on_disk,
            "a migration on disk is not in FILES (or the reverse)"
        );
    }
}
