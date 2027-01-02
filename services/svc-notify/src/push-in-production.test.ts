/**
 * The application with real money and people's phones. It sends nothing until the owner writes `PUSH=on`, and then only to the device that said yes. Run
 * with the settings that a real server makes for itself and the very sender that stands beside it; only the phone's own push service is a stand-in.
 */
import { createECDH, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { createPushGatewayServer } from '../../../tooling/beta/beta-push-gateway.mjs';
import { makeSettings, NEEDED, readOwnerFile } from '../../../tooling/host/settings.mjs';
import { MemoryDeliveryStore, MemoryTargetStore } from './channel-store.js';
import { channelsFromEnv } from './channels/registry.js';
import { NotificationDispatcher } from './dispatch.js';
import { subscribeNotificationEvents } from './events.js';
import { NotifyService } from './notify-service.js';
import { pushKeyPolicy } from './push-key.js';
import { MemoryNotifyStore } from './store.js';

const [ALICE, BOB, HERE] = ['1', '2', '5'].map((n) => `${n.repeat(8)}-${n.repeat(4)}-4${n.repeat(3)}-8${n.repeat(3)}-${n.repeat(12)}`) as [
  string,
  string,
  string,
];
const at = (file: string) => readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8');
const closing: (() => void)[] = [];
afterEach(() => closing.splice(0).forEach((close) => close()));

interface Rang {
  readonly endpoint: string;
  readonly says: string;
}
async function realServer(push: string) {
  const owner = readOwnerFile(at('tooling/host/owner.env.example'));
  for (const name of NEEDED) owner.env[name] = name === 'SITE' ? 'app.example.com' : 'x';
  if (push) owner.env['PUSH'] = push;
  const made = makeSettings({ as: 'production', owner, compose: at('docker-compose.apps.yml') });
  const rang: Rang[] = [];
  const gateway = createPushGatewayServer({
    secrets: made.sender,
    sendPush: async ({ subscription, wirePayload }) => {
      rang.push({ endpoint: subscription.endpoint, says: JSON.stringify(wirePayload) });
      return { ok: true, status: 201, id: `phone-${rang.length}` };
    },
  });
  await new Promise<void>((done) => gateway.listen(0, '127.0.0.1', done));
  closing.push(() => gateway.close());
  const here = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`;
  // In the stack the sender has the name `push`. Here it stands at a port of its own.
  const toSender: typeof fetch = (input, init) => fetch(String(input).replace('http://push:6295', here), init);

  const env: Record<string, string | undefined> = { ...made.env, ...made.own['svc-notify'] };
  const channels = channelsFromEnv({ ...env, NOTIFY_GATEWAY_TIMEOUT_MS: 2_000 }, toSender);
  await channels.probeAll();
  const [targets, deliveries] = [new MemoryTargetStore(), new MemoryDeliveryStore()];
  const dispatcher = new NotificationDispatcher(channels, targets, deliveries, {
    maxAttempts: 3,
    outOfAppEnabled: true,
    liveSignIns: async () => new Set([HERE]),
    takenBackAt: async () => null,
  });
  const notify = new NotifyService(
    new MemoryNotifyStore(),
    { fanoutEnabled: true, verifyTtlMinutes: 15, verifyCodePepper: 'a'.repeat(64) },
    { targets, deliveries, channels, dispatcher },
  );
  await subscribeNotificationEvents(new MemoryEventBus('svc-trade'), notify);
  const fill = (userId: string, n: number) =>
    notify.create({
      userId,
      kind: 'trade.fill',
      titleKey: 'notify.trade.fill.title',
      bodyKey: 'notify.trade.fill.body',
      severity: 'info',
      sourceSubject: 'intafaced.trade.fill.settled',
      sourceIdempotencyKey: `fill-${n}`,
      params: { side: 'buy', qty: '0.1', marketId: 'BTC-PERP', price: '64000' },
    });
  return { env, channels, notify, targets, fill, rang };
}
function phone(name: string) {
  const key = createECDH('prime256v1');
  key.generateKeys();
  const keys = { p256dh: key.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') };
  const endpoint = `https://fcm.googleapis.com/fcm/send/TEST-${name}`;
  return { endpoint, address: JSON.stringify({ endpoint, keys }) };
}

// Catches: a real server that rings phones before its owners said so, or under a word that isn't their yes.
it.each(['', 'off', 'true'])('with PUSH=%s nothing leaves it, also to a phone that said yes before', async (word) => {
  const { env, channels, notify, targets, fill, rang } = await realServer(word);
  expect(env['APP_ENV']).toBe('prod');
  expect([env['NOTIFY_PUSH_GATEWAY_URL'], env['COMPOSE_PROFILES'], env['WATCH_PUSHES']]).toEqual([undefined, undefined, 'off']);
  expect(pushKeyPolicy(env)).toMatchObject({ publicKey: null, unsetCode: 'notify.push_key_unset' });
  expect(channels.status().find((one) => one.channel === 'push')).toMatchObject({ available: false });
  const { address } = phone('earlier');
  await targets.upsert({
    userId: ALICE,
    channel: 'push',
    address,
    signIn: HERE,
    locale: 'en',
    verifyTokenHash: 'hash',
    verifyExpiresAt: new Date(Date.now() + 60_000),
  });
  await targets.markVerified(ALICE, 'push', 'hash', new Date());
  await fill(ALICE, 1);
  expect(
    await notify.registerTarget({ userId: BOB, channel: 'push', address: phone('new').address, locale: 'en', signIn: HERE }),
  ).not.toMatchObject({
    status: 'sent',
  });
  expect(rang).toEqual([]);
});

// Catches: a yes of the owner that rings nobody, or somebody else's phone.
it('with PUSH=on a fill rings the phone of the one whose fill it is, once it said yes, and no other', async () => {
  const { env, notify, fill, rang } = await realServer('on');
  expect(env['COMPOSE_PROFILES']).toBe('push');
  expect(pushKeyPolicy(env).publicKey).toBe(env['NOTIFY_PUSH_PUBLIC_KEY']);
  const [hers, his] = [phone('alice'), phone('bob')];
  for (const [userId, { address, endpoint }] of [
    [ALICE, hers],
    [BOB, his],
  ] as const) {
    expect(await notify.registerTarget({ userId, channel: 'push', address, locale: 'en', signIn: HERE })).toMatchObject({ status: 'sent' });
    expect(rang.at(-1)?.endpoint).toBe(endpoint);
    await fill(userId, rang.length);
    expect(rang.at(-1)?.says, 'nothing before they said yes').toMatch(/\d{6}/);
    expect(await notify.verifyTarget(userId, 'push', /\b(\d{6})\b/.exec(rang.at(-1)?.says ?? '')?.[1] ?? '')).toEqual({
      status: 'verified',
    });
  }
  const before = rang.length;
  await fill(ALICE, 100);
  await fill(ALICE, 100);
  expect(rang.slice(before).map((one) => one.endpoint)).toEqual([hers.endpoint]);
  expect(rang.at(-1)?.says).toContain('BTC-PERP');
});
