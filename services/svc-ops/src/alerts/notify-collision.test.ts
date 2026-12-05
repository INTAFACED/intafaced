import postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import { createTestDatabase, postgresAvailable } from '@intafaced/db/testing';
import { migrateOutreach } from '../db/migrate.js';
import { type AlertNotifyStore, createMemoryNotify, createPgNotify } from './notify-store.js';

// The ordinal is counted per contact point, so a contact's second integration never reuses the first one's id.
const at = '2026-10-23T00:00:00.000Z';
const who = { actor: 'operator-1', reason: 'multi-integration contact', at };
const contact = {
  id: 'pager',
  name: 'Pager',
  integrations: [
    { id: 'primary', kind: 'email' as const, address: 'primary@example.test' },
    { id: 'backup', kind: 'email' as const, address: 'backup@example.test' },
  ],
  key: 'contact-key-01',
  ...who,
};

type Notify = AlertNotifyStore;

async function sendBoth(store: Notify) {
  await store.saveContact(contact);
  const first = await store.testChannel({ contactId: 'pager', integrationId: 'primary', key: 'test-key-0001', ...who });
  const second = await store.testChannel({ contactId: 'pager', integrationId: 'backup', key: 'test-key-0002', ...who });
  const third = await store.testChannel({ contactId: 'pager', integrationId: 'primary', key: 'test-key-0003', ...who });
  return [first.notificationId, second.notificationId, third.notificationId];
}

describe('alert notification ids across integrations of one contact point', () => {
  it('gives each integration its own id in memory', async () => {
    expect(await sendBoth(createMemoryNotify())).toEqual(['ops:notify:pager:1', 'ops:notify:pager:2', 'ops:notify:pager:3']);
  });
});

const available = await postgresAvailable();

describe.skipIf(!available)('alert notification ids across integrations on real PostgreSQL', () => {
  it('gives each integration its own id and never hits the primary key', async () => {
    const database = await createTestDatabase({ service: 'ops' });
    const sql = postgres(database.url, { max: 2, onnotice: () => undefined });
    try {
      await migrateOutreach(sql);
      expect(await sendBoth(createPgNotify(sql))).toEqual(['ops:notify:pager:1', 'ops:notify:pager:2', 'ops:notify:pager:3']);
      expect(await sql`SELECT integration_id, ordinal FROM ops.alert_notifications ORDER BY ordinal`).toEqual([
        { integration_id: 'primary', ordinal: 1 },
        { integration_id: 'backup', ordinal: 2 },
        { integration_id: 'primary', ordinal: 3 },
      ]);
    } finally {
      await sql.end();
      await database.drop();
    }
  });
});
