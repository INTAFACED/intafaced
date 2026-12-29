import postgres from 'postgres';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  interface ProvidedContext {
    /** The migrated database that `opsDatabase` copies, or null when Postgres could not be reached. */
    opsTemplate: string | null;
  }
}

/** Runs the service's real migrations once for the whole run. Its packages are imported late: `ensure-built` makes them first. */
export default async function setup(project: TestProject): Promise<(() => Promise<void>) | undefined> {
  const { createTestDatabase } = await import('@intafaced/db');
  const { migrateOutreach } = await import('../db/migrate.js');
  const template = await createTestDatabase({ service: 'ops' }).catch(() => null);
  if (!template) {
    // Each test then opens Postgres itself and says what is wrong.
    project.provide('opsTemplate', null);
    return undefined;
  }
  try {
    // A plain connection, as the service's own: a migration that needs a search path has to fail here too.
    const sql = postgres(template.url, { infer: true, max: 1, onnotice: () => undefined });
    try {
      await migrateOutreach(sql);
    } finally {
      // Postgres copies only a database that nobody is connected to.
      await Promise.all([sql.end(), template.sql.end()]);
    }
  } catch (error) {
    await template.drop();
    throw error;
  }
  project.provide('opsTemplate', template.database);
  return () => template.drop();
}
