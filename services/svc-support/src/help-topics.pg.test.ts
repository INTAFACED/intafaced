import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { router } from '@intafaced/contracts/trpc';
import { SqlKbLibraryBook } from './kb-library.js';
import { kbLibraryProcedures } from './kb-library-router.js';
import { PostgresSupportStore } from './store.js';
import { SupportService } from './support-service.js';

const ADMIN_URL = process.env.TEST_DATABASE_URL_SUPPORT_ADMIN ?? 'postgres://127.0.0.1:5432/postgres';
const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', 'drizzle');
const database = `svc_support_help_topics_${process.pid}_test`;

const admin = postgres(ADMIN_URL, { max: 1, onnotice: () => undefined });
let sql: postgres.Sql;

beforeAll(async () => {
  await admin.unsafe(`CREATE DATABASE "${database}"`);
  const url = new URL(ADMIN_URL);
  url.pathname = `/${database}`;
  sql = postgres(url.toString(), { max: 2, onnotice: () => undefined });
  await sql.unsafe('CREATE SCHEMA support');
  for (const name of readdirSync(drizzle)
    .filter((entry) => entry.endsWith('.sql') && !entry.endsWith('.down.sql'))
    .sort())
    await sql.unsafe(readFileSync(join(drizzle, name), 'utf8'));
}, 60_000);

afterAll(async () => {
  await sql?.end();
  await admin.unsafe(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
  await admin.end();
});

// Catches: a database built from the migrations with no topics, or a topic with no answer filed under it, so Help opens on
// "no topics" (the beta did). The rows live in SQL, which types, schemas and the in-memory tests never read.
it('a fresh support database gives Help six topics with answers in each, and leads with the answer people open', async () => {
  const support = new SupportService(new PostgresSupportStore(sql));
  const help = router(
    kbLibraryProcedures(
      new SqlKbLibraryBook(sql),
      support,
      async () => undefined,
      (err) => {
        throw err;
      },
    ),
  ).createCaller({ principal: null } as never);

  const library = await help.kbLibrary();
  expect(library.categories.map((topic) => topic.name)).toEqual([
    'Getting started',
    'Deposits and withdrawals',
    'Trading on the desk',
    'Your wallet',
    'Account and security',
    'Fees and limits',
  ]);
  const published = await support.listKbVisible();
  const answers = library.categories.map((topic) => {
    const shelves = new Set(topic.sections.map((section) => section.id));
    return published.filter((article) => article.sectionId && shelves.has(article.sectionId)).length;
  });
  expect(answers.every((count) => count > 0)).toBe(true);
  expect(answers.reduce((sum, count) => sum + count, 0)).toBe(published.length);

  await support.kbSearchClick({ articleId: 'kb-wallet-backup', query: 'lost phone', clientRequestId: 'help-topics-click-1' });
  expect((await help.kbPopular({ limit: 6 })).map((article) => article.id)[0]).toBe('kb-wallet-backup');
}, 60_000);
