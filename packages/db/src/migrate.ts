import type { Config } from 'drizzle-kit';

export function drizzleConfig(options: {
  schema: string;
  schemaPath?: string;
  out?: string;
  url?: string;
}): Config {
  const url = options.url ?? process.env.DATABASE_URL ?? `postgres://svc_${options.schema}:svc_${options.schema}@localhost:5432/intafaced`;

  return {
    dialect: 'postgresql',
    schema: options.schemaPath ?? './src/db/schema.ts',
    out: options.out ?? './drizzle',
    schemaFilter: [options.schema],
    dbCredentials: { url },
    strict: true,
    verbose: true,
  };
}

export const MIGRATION_CONVENTION = {
  upSuffix: '.sql',
  downSuffix: '.down.sql',
  journal: 'meta/_journal.json',
} as const;
