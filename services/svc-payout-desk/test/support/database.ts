import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

const open = (url: string): postgres.Sql => postgres(url, { infer: true, max: 1, onnotice: () => undefined });

/**
 * For a Postgres of a test run, which is thrown away with it: it does not wait for the disk after each transaction. That only matters when the
 * computer itself loses its power. Here only servers of ours are killed, never Postgres, so what is stored and what is not stays the same.
 */
export async function neverWaitForTheDisk(url: string): Promise<void> {
  const sql = open(url);
  for (const setting of ['fsync', 'synchronous_commit', 'full_page_writes']) await sql.unsafe(`ALTER SYSTEM SET ${setting} = off`);
  await sql`SELECT pg_reload_conf()`;
  await sql.end();
}

/** Gives a database the service's tables, as a deploy does. */
export function giveTables(url: string): void {
  const cwd = fileURLToPath(new URL('../..', import.meta.url));
  const env = { ...process.env, DATABASE_URL: url };
  const done = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/migrate.ts'], { cwd, env, encoding: 'utf8' });
  if (done.status !== 0) throw new Error(`migrations failed:\n${done.stdout}${done.stderr}`);
}

/** A database of its own with everything that is in this one. Nobody may be connected to this one. */
export async function copyOf(url: string): Promise<{ url: string; drop: () => Promise<void> }> {
  const name = `payout_desk_sim_${randomBytes(6).toString('hex')}`;
  const at = (database: string): string => Object.assign(new URL(url), { pathname: `/${database}` }).href;
  const ask = async (statement: string): Promise<void> => {
    const sql = open(at('postgres'));
    await sql.unsafe(statement).finally(() => sql.end());
  };
  await ask(`CREATE DATABASE ${name} TEMPLATE ${new URL(url).pathname.slice(1)}`);
  return { url: at(name), drop: () => ask(`DROP DATABASE ${name} WITH (FORCE)`) };
}
