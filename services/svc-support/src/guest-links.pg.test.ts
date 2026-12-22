import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { GuestRequests, type GuestTicketDesk } from './guest-requests.js';
import type { GuestVerificationDoor } from './guest-verification-client.js';

const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

let db: TestDatabase | undefined;
beforeAll(async () => {
  db = await createTestDatabase({ service: 'support', url: process.env.TEST_DATABASE_URL, migrations });
}, 120_000);
afterAll(async () => {
  await db?.drop();
}, 30_000);

// Catches: a mailed link that still opens after its time, or a changed one that opens somebody's private request; only a browser walk opened one.
it('the link of a guest opens only their own request, and only for the published time', async () => {
  let now = new Date('2026-12-01T00:00:00Z');
  const links: string[] = [];
  const opened: string[] = [];
  const desk = {
    categories: async () => ({ categories: [] }),
    createTicket: async ({ userId }: { userId: string }) => ({ id: userId }),
    getTicket: async ({ userId, ticketId }: { userId: string; ticketId: string }) => {
      opened.push(`${userId}:${ticketId}`);
      return { id: ticketId };
    },
    listComments: async () => [],
  } as unknown as GuestTicketDesk;
  const door = {
    configured: true,
    send: async (mail: { link: string }) => {
      links.push(mail.link.split('#token=')[1]!);
      return { status: 'accepted' };
    },
  } as unknown as GuestVerificationDoor;
  const guests = new GuestRequests(
    db!.sql,
    desk,
    door,
    {
      linkTtlMinutes: 30,
      rateLimit: 5,
      rateWindowSeconds: 3600,
      retentionDays: 1,
      addressKey: 'ab'.repeat(32),
      publicOrigin: 'https://app.example',
    } as ConstructorParameters<typeof GuestRequests>[3],
    () => now,
  );
  const ask = async (email: string) => {
    await guests.create({ email, category: 'account', subject: 'TEST request', body: 'Please help me', clientRequestId: randomUUID() });
    return links.at(-1)!;
  };
  const changed = (token: string) => `${token.slice(0, -4)}${token.endsWith('AAAA') ? 'BBBB' : 'AAAA'}`;

  const [first, late] = [await ask('one@example.com'), await ask('two@example.com')];
  await expect(guests.verify({ token: changed(first) })).rejects.toMatchObject({ code: 'support.guest_link_invalid' });
  const mine = await guests.verify({ token: first });
  await guests.thread({ access: mine.access, limit: 10 });
  await expect(guests.thread({ access: changed(mine.access), limit: 10 })).rejects.toMatchObject({ code: 'support.guest_link_invalid' });
  expect(opened).toEqual([`${mine.ticketId}:${mine.ticketId}`]);

  now = new Date(now.getTime() + 30 * 60_000);
  await expect(guests.verify({ token: late })).rejects.toMatchObject({ code: 'support.guest_link_expired' });
  now = new Date(now.getTime() + 86_400_000);
  await expect(guests.thread({ access: mine.access, limit: 10 })).rejects.toMatchObject({ code: 'support.guest_link_expired' });
});
