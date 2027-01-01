use std::io::Write;

use service_kit::migrate::Migrations;

pub const FILES: [(&str, &str); 2] = [
    (
        "20261123173000_operator_reversal_once.sql",
        include_str!("../migrations/20261123173000_operator_reversal_once.sql"),
    ),
    (
        "20270101180000_rupiah.sql",
        include_str!("../migrations/20270101180000_rupiah.sql"),
    ),
];

pub const DEFAULT_URL: &str = "postgres://svc_ledger:svc_ledger@localhost:5433/intafaced";

pub const MIGRATIONS: Migrations = Migrations {
    schema: "ledger",
    files: &FILES,
    default_url: DEFAULT_URL,
};

pub fn run(url: &str, out: &mut impl Write) -> Result<(), String> {
    MIGRATIONS.run(url, out)
}
