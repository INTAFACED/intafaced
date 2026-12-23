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
    MIGRATIONS.run(url, out)
}
