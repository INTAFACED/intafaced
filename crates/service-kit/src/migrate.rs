use std::io::Write;

use postgres::Client;

use crate::pg::db_message;
use crate::pg_line::connect;

#[derive(Debug, Clone, Copy)]
pub struct Migrations {
    pub schema: &'static str,
    pub files: &'static [(&'static str, &'static str)],
    pub default_url: &'static str,
}

impl Migrations {
    pub fn ups(&self) -> Vec<(&'static str, &'static str)> {
        let mut ups = self.files.to_vec();
        ups.sort_by(|a, b| a.0.cmp(b.0));
        ups
    }

    pub fn run(&self, url: &str, out: &mut impl Write) -> Result<(), String> {
        let mut sql = connect(url).map_err(|e| e.to_string())?;
        let result = self.apply(&mut sql, out);
        let _ = sql.close();
        result
    }

    fn apply(&self, sql: &mut Client, out: &mut impl Write) -> Result<(), String> {
        let db = |e: postgres::Error| db_message(&e);
        let schema = self.schema;
        let lock_key = format!("{schema}.__migrations");
        sql.execute(
            "SELECT pg_advisory_lock(hashtext($1)::bigint)",
            &[&lock_key],
        )
        .map_err(db)?;
        let result = self.apply_locked(sql, out);
        let _ = sql.execute(
            "SELECT pg_advisory_unlock(hashtext($1)::bigint)",
            &[&lock_key],
        );
        result
    }

    fn apply_locked(&self, sql: &mut Client, out: &mut impl Write) -> Result<(), String> {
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
