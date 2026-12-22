use std::io::Write;

use postgres::{Client, NoTls};

use crate::pg::db_message;

#[derive(Debug, Clone, Copy)]
pub struct Migrations {
    pub schema: &'static str,
    pub files: &'static [(&'static str, &'static str)],
    pub default_url: &'static str,
}

impl Migrations {
    pub fn ups(&self) -> Vec<(&'static str, &'static str)> {
        let mut ups: Vec<_> = self
            .files
            .iter()
            .copied()
            .filter(|(name, _)| !name.ends_with(".down.sql"))
            .collect();
        ups.sort_by(|a, b| a.0.cmp(b.0));
        ups
    }

    pub fn file(&self, name: &str) -> Result<&'static str, String> {
        self.files
            .iter()
            .find(|(n, _)| *n == name)
            .map(|(_, sql)| *sql)
            .ok_or_else(|| format!("ENOENT: no such file or directory, open '{name}'"))
    }

    pub fn run(&self, url: &str, down: bool, out: &mut impl Write) -> Result<(), String> {
        let mut sql = Client::connect(url, NoTls).map_err(|e| db_message(&e))?;
        let result = self.apply(&mut sql, down, out);
        let _ = sql.close();
        result
    }

    fn apply(&self, sql: &mut Client, down: bool, out: &mut impl Write) -> Result<(), String> {
        let db = |e: postgres::Error| db_message(&e);
        let schema = self.schema;
        let lock_key = format!("{schema}.__migrations");
        sql.execute(
            "SELECT pg_advisory_lock(hashtext($1)::bigint)",
            &[&lock_key],
        )
        .map_err(db)?;
        let result = self.apply_locked(sql, down, out);
        let _ = sql.execute(
            "SELECT pg_advisory_unlock(hashtext($1)::bigint)",
            &[&lock_key],
        );
        result
    }

    fn apply_locked(
        &self,
        sql: &mut Client,
        down: bool,
        out: &mut impl Write,
    ) -> Result<(), String> {
        let db = |e: postgres::Error| db_message(&e);
        let schema = self.schema;
        let mut say = |line: String| writeln!(out, "{line}").map_err(|e| e.to_string());
        let mut tx = sql.transaction().map_err(db)?;
        tx.batch_execute(&format!(
            "CREATE TABLE IF NOT EXISTS {schema}.__migrations (
           name text PRIMARY KEY,
           applied_at timestamptz NOT NULL DEFAULT now()
         )"
        ))
        .map_err(db)?;
        tx.commit().map_err(db)?;
        let ups = self.ups();
        let applied: Vec<String> = sql
            .query(&format!("SELECT name FROM {schema}.__migrations"), &[])
            .map_err(db)?
            .iter()
            .map(|r| r.try_get::<_, String>(0))
            .collect::<Result<_, _>>()
            .map_err(db)?;
        if down {
            for (up, _) in reversal_names(&ups, &applied) {
                let down_file = format!("{}.down.sql", up.strip_suffix(".sql").unwrap_or(up));
                let body = self.file(&down_file)?;
                let mut tx = sql.transaction().map_err(db)?;
                let gone = tx
                    .execute(
                        &format!("DELETE FROM {schema}.__migrations WHERE name = $1"),
                        &[&up],
                    )
                    .map_err(db)?
                    == 0;
                if gone {
                    continue;
                }
                say(format!("↓ {down_file}"))?;
                tx.batch_execute(body).map_err(db)?;
                tx.commit().map_err(db)?;
            }
            say("✓ reversed".to_owned())?;
            return Ok(());
        }
        if let Some(refusal) = incomplete(schema, &ups, &applied) {
            return Err(refusal);
        }
        for (name, body) in ups {
            if applied.iter().any(|a| a == name) {
                say(format!("· {name} (already applied)"))?;
                continue;
            }
            let mut tx = sql.transaction().map_err(db)?;
            let seen = tx
                .query(
                    &format!("SELECT 1 FROM {schema}.__migrations WHERE name = $1"),
                    &[&name],
                )
                .map_err(db)?;
            if !seen.is_empty() {
                say(format!("· {name} (already applied)"))?;
                continue;
            }
            say(format!("↑ {name}"))?;
            tx.batch_execute(body).map_err(db)?;
            tx.execute(
                &format!("INSERT INTO {schema}.__migrations (name) VALUES ($1)"),
                &[&name],
            )
            .map_err(db)?;
            tx.commit().map_err(db)?;
        }
        say("✓ migrations up to date".to_owned())?;
        Ok(())
    }
}

/// The first file is the whole starting schema and keeps the name of the last step it replaced, so a database that ran
/// those steps skips it. One that ran only some of them is refused before anything changes.
fn incomplete(schema: &str, ups: &[(&str, &str)], applied: &[String]) -> Option<String> {
    let (start, _) = ups.first()?;
    let last = applied.iter().max()?;
    (!applied.iter().any(|a| a == start)).then(|| {
        format!(
            "{schema}.migrations_incomplete: this database stopped at {last}, before the starting schema {start}. \
             Nothing was changed. Make the database new, or first run the last release that still had the older steps."
        )
    })
}

pub fn reversal_names<'a>(
    ups: &[(&'a str, &'a str)],
    applied: &[String],
) -> Vec<(&'a str, &'a str)> {
    ups.iter()
        .rev()
        .copied()
        .filter(|(name, _)| applied.iter().any(|a| a == name))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_reversal_runs_latest_first_and_skips_a_file_never_applied() {
        let applied = vec!["0001_a.sql".to_owned()];
        assert_eq!(
            reversal_names(&SET.ups(), &applied),
            vec![("0001_a.sql", "a")]
        );
        let both = vec!["0001_a.sql".to_owned(), "0002_b.sql".to_owned()];
        assert_eq!(
            reversal_names(&SET.ups(), &both),
            vec![("0002_b.sql", "b"), ("0001_a.sql", "a")]
        );
    }

    const FILES: [(&str, &str); 4] = [
        ("0002_b.sql", "b"),
        ("0001_a.down.sql", "a down"),
        ("0001_a.sql", "a"),
        ("0002_b.down.sql", "b down"),
    ];
    const SET: Migrations = Migrations {
        schema: "x",
        files: &FILES,
        default_url: "postgres://x@localhost/x",
    };

    #[test]
    fn ups_run_in_name_order_without_their_reversals() {
        assert_eq!(SET.ups(), vec![("0001_a.sql", "a"), ("0002_b.sql", "b")]);
    }

    #[test]
    fn a_database_that_stopped_before_the_starting_schema_is_refused() {
        let ran = |names: &[&str]| names.iter().map(|n| (*n).to_owned()).collect::<Vec<_>>();
        let of = |names: &[&str]| incomplete("x", &SET.ups(), &ran(names));
        assert_eq!(of(&[]), None);
        assert_eq!(of(&["0000_old.sql", "0001_a.sql"]), None);
        assert!(of(&["0000_old.sql"]).is_some_and(|e| {
            e.starts_with("x.migrations_incomplete: this database stopped at 0000_old.sql, before the starting schema 0001_a.sql")
        }));
    }

    #[test]
    fn a_missing_file_is_named_as_read_file_names_it() {
        assert_eq!(SET.file("0002_b.down.sql"), Ok("b down"));
        assert_eq!(
            SET.file("0003_c.down.sql"),
            Err("ENOENT: no such file or directory, open '0003_c.down.sql'".to_owned())
        );
    }
}
