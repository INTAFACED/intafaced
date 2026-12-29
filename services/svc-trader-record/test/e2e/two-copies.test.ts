import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { forget } from '../../src/domain/forget.js';
import { openDatabase, type Sql } from '../../src/store/db.js';

/** Two servers with one database, as while a new version takes the place of the old one. What one process puts in turns, two do at once. */
const copies: Sql[] = [];
beforeAll(async () => {
  copies.push(openDatabase(inject('postgres'), 2), openDatabase(inject('postgres'), 2));
  // Each deletion rests right before its commit, long enough for the other to look for further records too.
  await copies[0]
    ?.unsafe(`CREATE FUNCTION trader_record.rests() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN PERFORM pg_sleep(0.5); RETURN NULL; END';
    CREATE CONSTRAINT TRIGGER rests AFTER DELETE ON trader_record.records DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION trader_record.rests()`);
});
afterAll(async () => {
  await copies[0]?.unsafe('DROP TRIGGER rests ON trader_record.records; DROP FUNCTION trader_record.rests()');
  await Promise.all(copies.map(async (sql) => sql.end({ timeout: 5 })));
});

it('the last two records of an address, deleted by two servers at once: nothing of it is left', async () => {
  const [sql] = copies;
  if (sql === undefined) throw new Error('no database');
  const address = `0x${'d2'.repeat(20)}`;
  await sql`INSERT INTO accounts (address) VALUES (${address})`;
  const both = copies.map((copy) => ({ copy, id: randomUUID() }));
  for (const { id } of both)
    await sql`INSERT INTO records (id, address, caller, state, request_key, request_hash) VALUES (${id}, ${address}, 'c', 'reading', ${id}, 'h')`;
  await sql`INSERT INTO read_progress (address, source, read_to_ms) VALUES (${address}, 'fills', 1)`;
  const answers = await Promise.all(both.map(async ({ copy, id }) => forget({ sql: copy }, { id, address, unaskedDays: null })));
  const [left] = await sql`SELECT (SELECT count(*)::int FROM records WHERE address = ${address}) AS records,
    (SELECT count(*)::int FROM accounts WHERE address = ${address}) AS accounts, (SELECT count(*)::int FROM read_progress WHERE address = ${address}) AS read`;
  expect([left, answers.map((a) => a?.left).sort()]).toEqual([{ records: 0, accounts: 0, read: 0 }, ['nothing', 'same_address']]);
});
