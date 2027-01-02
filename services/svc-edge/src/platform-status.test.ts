import { platformStatusSchema, PLATFORM_STATUS_PATH } from '@intafaced/contracts/platform-status';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { judge, PlatformWatch, registerPlatformStatus, type Facts, type Heard } from './platform-status.js';

const NOW = Date.parse('2027-01-02T00:00:00.000Z');
const ago = (ms: number): string => new Date(NOW - ms).toISOString();
const ok = (body: unknown): Heard => ({ status: 200, body });
const level = [{ price: '100', amount: '1' }];
const book = (over: object = {}): Heard => ok({ value: { bids: level, asks: level }, asOf: ago(1_000), reportedAt: ago(1_000), ...over });
const alerts = (over: object = {}): Heard =>
  ok({ ready: true, fanoutEnabled: true, alerts: { venue: { canFire: true }, sweep: { lastAt: ago(3_000) }, ...over } });
const WELL: Facts = {
  identity: ok({ database: true }),
  trade: ok({ ready: true, newOrders: 'open' }),
  book: book(),
  protocol: ok({ ready: true }),
  protocolRuns: ok({ ok: true }),
  notify: alerts(),
  stopped: false,
};
const said = (over: Partial<Facts>): string[] =>
  Object.values(judge({ ...WELL, ...over }, NOW)).map(({ state, why }) => (why ? `${state} ${why}` : state));
const AWAY = { status: 503, body: { code: 'NetworkError', intafacedCode: 'trade.venue_unreachable' } };

describe('whether each part works', () => {
  // Catches: a part that gives no answer, or one that nobody could measure, told to people as working.
  it.each<[string, Partial<Facts>, string[]]>([
    ['everything answers', {}, ['works', 'works', 'works', 'works']],
    ['signing in gives no answer', { identity: null }, ['down away', 'works', 'works', 'works']],
    ['signing in can’t read its people', { identity: ok({ database: false }) }, ['down away', 'works', 'works', 'works']],
    ['our trading service is gone', { trade: null, book: null }, ['works', 'down away', 'down away', 'down away']],
    ['the exchange is gone', { book: AWAY }, ['works', 'down exchange_away', 'down exchange_away', 'down exchange_away']],
    [
      'its book is old',
      { book: book({ reportedAt: ago(600_000) }) },
      ['works', 'partly exchange_old', 'partly exchange_old', 'partly exchange_old'],
    ],
    [
      'its book is empty',
      { book: book({ value: { bids: [], asks: level } }) },
      ['works', 'partly exchange_old', 'partly exchange_old', 'partly exchange_old'],
    ],
    ['a person stopped new orders here', { stopped: true }, ['works', 'partly new_orders_stopped', 'works', 'works']],
    [
      'a person stopped them on the machine',
      { trade: ok({ newOrders: 'stopped' }) },
      ['works', 'partly new_orders_stopped', 'works', 'works'],
    ],
    [
      'new orders are stopped and wallets can’t sign',
      { stopped: true, protocol: null, protocolRuns: null },
      ['works', 'partly new_orders_stopped', 'down away', 'works'],
    ],
    [
      'signing in is gone and prices are old',
      { identity: null, book: book({ reportedAt: ago(600_000) }) },
      ['down away', 'partly exchange_old', 'partly exchange_old', 'partly exchange_old'],
    ],
    ['nobody knows whether they are stopped', { trade: ok({ newOrders: 'unknown' }) }, ['works', 'unknown', 'works', 'works']],
    ['the network is gone', { protocol: { status: 503, body: { ready: false } } }, ['works', 'works', 'partly network_away', 'works']],
    ['the network hangs', { protocol: null }, ['works', 'works', 'partly network_away', 'works']],
    ['wallets can’t sign', { protocol: null, protocolRuns: null }, ['works', 'works', 'down away', 'works']],
    ['alerts weren’t looked at', { notify: alerts({ sweep: { lastAt: ago(600_000) } }) }, ['works', 'works', 'works', 'down late']],
    ['alerts were never looked at', { notify: alerts({ sweep: { lastAt: null } }) }, ['works', 'works', 'works', 'down late']],
    ['alerts can’t ring', { notify: alerts({ venue: { canFire: false } }) }, ['works', 'works', 'works', 'down not_connected']],
    ['an older service says less', { notify: ok({ ready: true }), identity: ok({}) }, ['down away', 'works', 'works', 'unknown']],
    [
      'no exchange was ever set',
      { book: { status: 404, body: { code: 'x', intafacedCode: 'trade.user_venue_off' } } },
      ['works', 'down not_connected', 'down not_connected', 'down not_connected'],
    ],
    [
      'nothing was set up',
      { identity: 'unset', trade: 'unset', book: 'unset', protocol: 'unset', protocolRuns: 'unset', notify: 'unset' },
      Array(4).fill('unknown'),
    ],
  ])('%s', (_, over, all) => expect(said(over)).toEqual(all));
});

const BODIES: Record<string, Heard> = {
  'http://identity/ready': WELL.identity,
  'http://trade/ready': WELL.trade,
  'http://trade/api/v1/venue/public-book': WELL.book,
  'http://protocol/ready': WELL.protocol,
  'http://protocol/health': WELL.protocolRuns,
  'http://notify/ready': WELL.notify,
};
function watched() {
  const box = { now: NOW, gone: new Set<string>(), asked: [] as string[] };
  const watch = new PlatformWatch({
    envLookup: (name) => (/^(IDENTITY|TRADE|PROTOCOL|NOTIFY)_URL$/.test(name) ? `http://${name.slice(0, -4).toLowerCase()}` : undefined),
    appEnv: 'prod',
    isKilled: () => false,
    now: () => box.now,
    againMs: 0,
    fetchFn: async (input) => {
      const url = new URL(String(input)),
        key = `${url.origin}${url.pathname}`;
      box.asked.push(key);
      const one = box.gone.has(url.hostname) ? null : BODIES[key];
      if (!one || one === 'unset') throw new TypeError('fetch failed');
      return Response.json(one.body, { status: one.status });
    },
  });
  const app = Fastify();
  registerPlatformStatus(app, watch);
  const read = async () => platformStatusSchema.parse((await app.inject(PLATFORM_STATUS_PATH)).json()).parts;
  return { box, watch, read };
}

describe('the answer for everybody', () => {
  // Catches: "works" before anything was asked, and one that stands on after the asking itself has stopped.
  it('is unknown before the first look and once the last one is old', async () => {
    const { box, watch, read } = watched();
    expect((await read()).map((one) => one.state)).toEqual(Array(4).fill('unknown'));
    await watch.look();
    expect((await read()).map((one) => one.state)).toEqual(Array(4).fill('works'));
    box.now += 5 * 60_000;
    expect((await read()).map((one) => one.state)).toEqual(Array(4).fill('unknown'));
  });

  // Catches: a time "since" that nobody saw, and one that moves with every look.
  it('says since when only for a change it saw', async () => {
    const { box, watch, read } = watched();
    const moves = async () => (await read()).find((one) => one.part === 'moves');
    await watch.look();
    expect(await moves()).toMatchObject({ state: 'works', since: null });
    box.now = NOW + 30_000;
    box.gone.add('protocol');
    await watch.look();
    box.now = NOW + 40_000;
    await watch.look();
    expect(await moves()).toMatchObject({ state: 'down', since: new Date(NOW + 30_000).toISOString() });
  });

  // Catches: a crowd on the page that uses up what the exchange lets us ask.
  it('asks nobody because somebody looks', async () => {
    const { box, watch, read } = watched();
    await watch.look();
    const asked = box.asked.length;
    await Promise.all(Array.from({ length: 50 }, read));
    expect(box.asked.length).toBe(asked);
  });
});
