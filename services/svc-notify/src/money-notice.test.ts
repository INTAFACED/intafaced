import { MemoryEventBus, type PayloadOf } from '@intafaced/events';
import { en } from '@intafaced/i18n';
import { expect, it } from 'vitest';
import { isPushAllowedKind } from './channels/channel.js';
import { renderInboxCopy, renderQuiet } from './channels/render.js';
import { subscribeNotificationEvents } from './events.js';
import { NotifyService } from './notify-service.js';
import { categoryFromKind } from './preferences/categories.js';
import { MemoryNotifyStore } from './store.js';

const ALICE = '11111111-1111-4111-8111-111111111111';
const AT = '2026-12-31T14:00:00.000Z';

// Catches: a notice without words, one that shows an amount to whoever hides them, and a warning that whoever has the phone can switch off.
it('says that money came and that a limit was raised, each once and in words', async () => {
  const [store, bus] = [new MemoryNotifyStore(), new MemoryEventBus('svc-money')];
  await subscribeNotificationEvents(bus, new NotifyService(store));
  const say = (more: Partial<PayloadOf<'moneyNotice'>>) => {
    const payload = { noticeKey: 'got:1', userId: ALICE, kind: 'got' as const, amount: '24.5', holdsFrom: null, at: AT, ...more };
    return bus.publish('moneyNotice', payload, { idempotencyKey: crypto.randomUUID() });
  };
  await say({});
  await say({});
  await say({ noticeKey: 'back:1', kind: 'came_back', amount: '1000' });
  await say({ noticeKey: 'limit:1', kind: 'higher_limit', amount: '500', holdsFrom: '2027-01-01T14:05:00.000Z' });
  await say({ noticeKey: 'limit:2', kind: 'higher_limit', amount: null, holdsFrom: '2027-01-01T14:05:00.000Z' });
  await say({ noticeKey: 'on:1', kind: 'payments_on', amount: null });
  const { items } = await store.list({ userId: ALICE, limit: 50, unreadOnly: false });
  const words = items.map((one) => renderInboxCopy(one, 'en'));
  expect(words.map(({ title }) => title).sort()).toEqual(
    [
      '$1,000.00 came back to you',
      'Payments from your wallet go again',
      'You got $24.50',
      'Your limit for a day goes up',
      'Your limit for a day goes up',
    ].sort(),
  );
  const bodies = words.map(({ body }) => body).join('\n');
  expect(bodies).toContain('From 2027-01-01 14:05 (UTC) up to $500.00 a day can leave your wallet.');
  expect(bodies).toContain('From 2027-01-01 14:05 (UTC) there is no limit for a day.');
  expect(bodies).not.toMatch(/\{|notify\./);
  expect(items.every(({ titleKey }) => titleKey in en)).toBe(true);
  const got = items.find(({ kind }) => kind === 'money.got');
  expect(got && renderQuiet(got, 'en')?.title).toBe('You got $••••');
  // Which notices may reach a phone is a decision of its own, and these aren't among them.
  expect(items.some(({ kind }) => isPushAllowedKind(kind))).toBe(false);
  const guards = items.filter(({ kind }) => kind.startsWith('money.guard.'));
  expect(guards.map(({ href, severity }) => [href, severity])).toEqual(Array(3).fill(['/my/limits', 'action']));
  expect(guards.every(({ kind }) => categoryFromKind(kind) === 'security')).toBe(true);
  expect(categoryFromKind('money.got')).toBe('orders');
});
