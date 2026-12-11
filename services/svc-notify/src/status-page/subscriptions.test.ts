import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { statusChallengeMet, statusChallengeText, statusPageConfigureInputSchema, type StatusChallenge } from '@intafaced/contracts';
import { MemoryStatusPageBook } from './book.js';
import { NoMailer, type MailOutcome, type StatusMail, type StatusMailer } from './mailer.js';
import { MemorySubscriptionStore, StatusSubscriptions } from './subscriptions.js';
import { privateAddress } from './webhook.js';

const FOUNDER = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-10-23T12:00:00.000Z');
const SECRET = 'status-subscription-test-pepper-0123456789';

class Outbox implements StatusMailer {
  readonly kind = 'local-outbox' as const;
  readonly notConnected = null;
  readonly origin = 'https://site.test';
  readonly mail: StatusMail[] = [];
  async send(mail: StatusMail): Promise<MailOutcome> {
    this.mail.push(mail);
    return { status: 'accepted' };
  }
}

const solve = (challenge: StatusChallenge): string => {
  for (let n = 0; ; n += 1) {
    const nonce = n.toString(36);
    if (statusChallengeMet(createHash('sha256').update(statusChallengeText(challenge.token, nonce)).digest(), challenge.bits)) return nonce;
  }
};

const linkIn = (mail: StatusMail, path: string): string => {
  const match = new RegExp(`${path}\\?token=([^\\s]+)`).exec(mail.text);
  if (!match) throw new Error(`no ${path} link in: ${mail.text}`);
  return decodeURIComponent(match[1]!);
};

async function harness(opts: { mailer?: StatusMailer; settings?: Record<string, unknown>; secret?: string | null } = {}) {
  let now = NOW;
  const book = new MemoryStatusPageBook();
  await book.configure({
    input: statusPageConfigureInputSchema.parse({
      reason: 'TEST',
      expectedRevision: 0,
      componentCap: 5,
      challengeBits: 4,
      subscribeRatePerHour: 3,
      components: [
        { id: 'trading', name: 'Trading', group: null, source: null },
        { id: 'deposits', name: 'Deposits', group: null, source: null },
      ],
      ...opts.settings,
    }),
    by: FOUNDER,
    at: NOW.toISOString(),
  });
  const store = new MemorySubscriptionStore();
  const mailer = opts.mailer ?? new Outbox();
  const posts: { url: string; body: string; key: string | null }[] = [];
  const subs = new StatusSubscriptions({
    store,
    page: book,
    mailer,
    secret: opts.secret === undefined ? SECRET : opts.secret,
    linkTtlMinutes: 30,
    webhookTimeoutMs: 1000,
    resolve: async (host) => (host === 'hooks.example.com' ? ['93.184.216.34'] : host === 'sneaky.example.com' ? ['10.0.0.5'] : []),
    post: async (url, body, headers) => {
      posts.push({ url, body, key: headers['idempotency-key'] ?? null });
      return { ok: true };
    },
    now: () => now,
  });
  const subscribe = async (email: string, componentIds: string[] | null = null) => {
    const challenge = await subs.challenge();
    return subs.subscribe({ email, componentIds, challenge: { token: challenge.token, nonce: solve(challenge) } });
  };
  return { subs, store, mailer, posts, subscribe, at: (iso: string) => (now = new Date(iso)) };
}


describe('status subscriptions', () => {










  it('does not count an attempt when the confirmation has no sender (#10011)', async () => {
    const h = await harness({ mailer: new NoMailer() });
    await h.subscribe('pending@example.com');
    expect((await h.subs.find('pending@example.com'))!.deliveries).toEqual([
      expect.objectContaining({ status: 'pending', refusalCode: 'vendor.email', attempts: 0 }),
    ]);
  });
});

describe('status subscription review fixes', () => {




  it('a reminder whose email lease is still held by another worker stays undelivered (#10009)', async () => {
    const mailer = new Outbox();
    const h = await harness({ mailer });
    await h.subscribe('wait@example.com');
    await h.subs.confirm(linkIn(mailer.mail[0]!, '/status/confirm'));
    const subscriber = (await h.store.active())[0]!;
    const notice = { id: 'm-lease', title: 'TEST', startsAt: new Date('2026-10-23T13:00:00Z'), components: [] };
    const event = `${notice.id}:reminder:30`;
    const key = `${event}:${subscriber.id}:r${subscriber.revision}:email`;
    const claimedAt = new Date('2026-10-23T12:30:45Z');
    await h.store.claimDelivery({ key, event, subscriberId: subscriber.id, channel: 'email' });
    expect(await h.store.takeDelivery(key, claimedAt, new Date('2026-10-23T12:32:45Z'))).toBe(true);
    h.at('2026-10-23T12:32:00Z');
    expect(await h.subs.remind(notice, 30)).toEqual({ undelivered: 1 });
  });
});


describe('webhook targets', () => {
  it('names private addresses', () => {
    for (const ip of [
      '10.1.2.3',
      '127.0.0.1',
      '169.254.169.254',
      '172.20.0.1',
      '100.64.0.1',
      '::1',
      'fd00::1',
      'fe80::1',
      '::ffff:10.0.0.1',
      '2002:5db8:d822::1',
    ])
      expect(privateAddress(ip), ip).toBe(true);
    for (const ip of ['93.184.216.34', '2606:4700::1111', '::ffff:5db8:d822']) expect(privateAddress(ip), ip).toBe(false);
  });


});

describe('subscriber desk (SP-status-04 delivery rows and safeguards)', () => {
  const notice = { id: 'n-desk', kind: 'incident' as const, title: 'Trading slow', body: 'Looking.', components: ['trading'] };









  it('a new subscription does not receive a retry from before it subscribed (#10010)', async () => {
    class Flaky extends Outbox {
      failUpdates = true;
      override async send(mail: StatusMail): Promise<MailOutcome> {
        if (this.failUpdates && mail.subject.startsWith('Status update')) return { status: 'failed' };
        return super.send(mail);
      }
    }
    const mailer = new Flaky();
    const h = await harness({ mailer });
    const address = 'returning@example.com';
    await h.subscribe(address, ['trading']);
    const { manageToken } = await h.subs.confirm(linkIn(mailer.mail[0]!, '/status/confirm'));
    const before = { id: 'n-before-resubscribe', kind: 'incident' as const, title: 'TEST', body: 'TEST', components: ['trading'] };
    await h.subs.fanOut(before);
    expect((await h.subs.eventDeliveries(before.id)).rows[0]?.status).toBe('failed');
    await h.subs.unsubscribe(manageToken);
    h.at('2026-10-23T12:01:00Z');
    await h.subscribe(address, ['deposits']);
    await h.subs.confirm(linkIn(mailer.mail.at(-1)!, '/status/confirm'));
    mailer.failUpdates = false;
    await h.subs.retry(before);
    expect(mailer.mail.filter((mail) => mail.subject.startsWith('Status update'))).toHaveLength(0);
  });
});
