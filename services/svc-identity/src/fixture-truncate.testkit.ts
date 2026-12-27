import { appendFileSync } from 'node:fs';
import {
  createTestDatabase as createRunDatabase,
  createTestDb as createSchemaTestDb,
  type TestDatabase,
  type TestDatabaseOptions,
  type TestDb,
  type TestDbOptions,
} from '@intafaced/db';

const FIXTURE_TRUNCATE_ATTEMPTS = 4;

function postgresCode(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null || !('code' in err)) return undefined;
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

async function retryFixtureTruncate(run: () => Promise<void>): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await run();
      return;
    } catch (err) {
      if (postgresCode(err) !== '40P01' || attempt >= FIXTURE_TRUNCATE_ATTEMPTS) throw err;
    }
  }
}

async function timed<T>(name: string, run: () => Promise<T>): Promise<T> {
  const t = performance.now();
  try {
    return await run();
  } finally {
    appendFileSync(process.env.LAB_OUT!, `${name}\t${performance.now() - t}\n`);
  }
}

function withFixtureTruncateRetry<T extends { truncateAll(): Promise<void>; drop(): Promise<void> }>(db: T): T {
  const truncateAll = db.truncateAll.bind(db);
  const drop = db.drop.bind(db);
  return Object.assign(db, {
    truncateAll: () => timed('truncateAll', () => retryFixtureTruncate(truncateAll)),
    drop: () => timed('drop', drop),
  });
}

export async function createTestDb(options: TestDbOptions): Promise<TestDb> {
  return withFixtureTruncateRetry(await timed('createTestDb', () => createSchemaTestDb(options)));
}

export async function createTestDatabase(options: TestDatabaseOptions): Promise<TestDatabase> {
  return withFixtureTruncateRetry(await timed('createTestDatabase', () => createRunDatabase(options)));
}
