import { rowsOf, type ScanMarket, type ScanQuote } from '@intafaced/conditions/scan';
import type { ScanAsk } from '@intafaced/contracts/scan-rules';
import { TRADE_HOURLY_RSI } from '@intafaced/contracts/trade-hourly-rsi-procedures';
import { en } from '@intafaced/i18n';
import { describe, expect, it } from 'vitest';
import { isPushAllowedKind } from '../channels/channel.js';
import type { CreateNotificationInput } from '../notify-service.js';
import { createMarketLook, type MarketLook } from './market-look.js';
import { SCAN_MATCHED, ScanWatch, type OwnMarkets } from './service.js';
import { FRESH, type KeptScan, type ScanStore } from './store.js';

const words = (key: string, params: Record<string, unknown>): string =>
  String(en[key as keyof typeof en]).replace(/\{(\w+)\}/g, (_, name: string) => String(params[name]));
const MINUTE = 60_000;
const T0 = Date.parse('2026-12-31T12:00:30Z');
const FALLEN: ScanAsk = { span: 1, which: 'all', floor: 1e6, when: [{ of: 'day', way: 'below', than: -5 }] };

function kept(): ScanStore & { all: KeptScan[] } {
  const all: KeptScan[] = [];
  const at = (id: string) => all.findIndex((one) => one.id === id);
  return {
    all,
    list: async (userId) => all.filter((one) => one.userId === userId),
    active: async () => all.filter((one) => one.active),
    async put(scan, most) {
      if (all.length >= most) return null;
      const one: KeptScan = { ...scan, id: `s${all.length}`, active: true, state: FRESH, rev: 1, createdAt: new Date(T0), checkedAt: null };
      all.push(one);
      return one;
    },
    async setActive(_user, id, active) {
      const i = at(id);
      all[i] = { ...all[i]!, active, rev: all[i]!.rev + 1, ...(active ? { state: FRESH } : {}) };
      return all[i]!;
    },
    remove: async (_user, id) => all.splice(at(id), 1).length > 0,
    async looked(scan, state, when) {
      const i = at(scan.id);
      if (all[i]?.rev !== scan.rev || !all[i]?.active) return false;
      all[i] = { ...all[i]!, state, checkedAt: when, rev: scan.rev + 1 };
      return true;
    },
  };
}

function world(own: Partial<OwnMarkets> = {}) {
  let now = T0,
    away = false;
  const moves: Record<string, number | null> = {
    'BTC-PERP': -0.01,
    'ETH-PERP': -0.01,
    'SOL-PERP': -0.08,
    'XRP-PERP': -0.01,
    'ADA-PERP': -0.01,
  };
  const sent: CreateNotificationInput[] = [];
  const store = kept();
  const look = async (): Promise<MarketLook | null> => {
    if (away) return null;
    const markets: ScanMarket[] = [],
      quotes: Record<string, ScanQuote> = {};
    for (const [id, move] of Object.entries(moves)) {
      markets.push({ id, base: id, kind: 'perp', group: 'crypto', open: true });
      quotes[id] = {
        mark: '100',
        change24h: move === null ? null : String(move),
        high24h: null,
        low24h: null,
        volume24h: '5000000',
        openInterest: null,
        funding: null,
      };
    }
    return { at: now, rows: (span, exactListings) => rowsOf({ markets, quotes, days: {}, now, span, since: () => null, exactListings }) };
  };
  const watch = new ScanWatch({
    store,
    notify: {
      // As the real one: a message under a name that is there already is no second message.
      async create(input) {
        const inserted = !sent.some((one) => one.sourceIdempotencyKey === input.sourceIdempotencyKey);
        if (inserted) sent.push(input);
        return { inserted, notification: null, dispatch: null };
      },
    },
    read: look,
    own: { watchlist: async () => null, held: async () => null, ...own },
    most: 10,
  });
  return {
    moves,
    sent,
    store,
    watch,
    said: () => sent.map((one) => [words(one.titleKey, one.params ?? {}), words(one.bodyKey, one.params ?? {})]),
    away: (is: boolean) => void (away = is),
    async pass(minutes: number) {
      for (let i = 0; i < minutes; i += 1) {
        now += MINUTE;
        await watch.look();
      }
    },
  };
}

describe('a saved scan that is watched with the app closed', () => {
  // Catches: a message about what matched all along, the same coin told every minute, and several coins of one minute told one by one.
  it('tells of a market once when it newly matches, and of several together', async () => {
    const w = world();
    await w.watch.watch('u', { scanId: 'a', name: 'Fallen', ask: FALLEN });
    await w.pass(3);
    expect(w.sent).toEqual([]);

    w.moves['ETH-PERP'] = -0.0612;
    await w.pass(10);
    expect(w.said()).toEqual([['Fallen: ETH', 'It matches now: 24h −6.12%.']]);
    expect(w.sent[0]).toMatchObject({ userId: 'u', ...SCAN_MATCHED, href: '/trade/futures?symbol=ETH-PERP' });
    expect(isPushAllowedKind(SCAN_MATCHED.kind)).toBe(true);

    w.moves['XRP-PERP'] = -0.06;
    w.moves['ADA-PERP'] = -0.07;
    await w.pass(10);
    // Four match by then, and the message counts the two that are new.
    expect(w.said()[1]).toEqual(['Fallen: XRP, ADA', '2 markets newly match: 24h below −5%.']);
    expect(w.sent).toHaveLength(2);
  });

  // Catches: a phone that rings all day for one coin on the edge, or for a scan that half the market walks in and out of.
  it('never floods: a coin on the edge once an hour, and a restless scan ever less often', async () => {
    const w = world();
    await w.watch.watch('u', { scanId: 'a', name: 'Fallen', ask: FALLEN });
    for (let i = 0; i < 40; i += 1) {
      w.moves['ETH-PERP'] = i % 2 ? -0.06 : -0.01;
      await w.pass(1);
    }
    expect(w.sent).toHaveLength(1);

    const busy = world();
    for (let i = 0; i < 300; i += 1) busy.moves[`C${i}-PERP`] = 0;
    await busy.watch.watch('u', { scanId: 'a', name: 'Fallen', ask: FALLEN });
    await busy.pass(1);
    for (let i = 0; i < 300; i += 1) {
      busy.moves[`C${i}-PERP`] = -0.06;
      await busy.pass(1);
    }
    // Twelve in the first hour, one an hour after it, and nobody left out.
    expect(busy.sent.length).toBeLessThanOrEqual(17);
    await busy.pass(60);
    expect(busy.sent.reduce((n, one) => n + Number(one.params?.['count']), 0)).toBe(300);
  });

  // Catches: "can't tell" counted as "didn't match", which then rings when the figure comes back.
  it('takes what can’t be told neither for a match nor for a miss', async () => {
    const w = world();
    w.moves['ETH-PERP'] = null;
    await w.watch.watch('u', { scanId: 'a', name: 'Fallen', ask: FALLEN });
    await w.pass(2);
    w.moves['ETH-PERP'] = -0.06;
    await w.pass(2);
    w.away(true);
    await w.pass(5);
    w.away(false);
    await w.pass(2);
    expect(w.sent).toEqual([]);
  });

  // Catches: a message about a scan somebody paused, a message for what happened during the pause, and one that is lost or doubled by a restart.
  it('says nothing while it is paused, and finishes a message that a stop cut off, once', async () => {
    const w = world();
    const one = (await w.watch.watch('u', { scanId: 'a', name: 'Fallen', ask: FALLEN }))!;
    await w.pass(1);
    await w.watch.setActive('u', one.id, false);
    w.moves['ETH-PERP'] = -0.06;
    await w.pass(2);
    await w.watch.setActive('u', one.id, true);
    await w.pass(2);
    expect(w.sent).toEqual([]);

    w.moves['XRP-PERP'] = -0.06;
    await w.pass(1);
    expect(w.sent).toHaveLength(1);
    // As if the service had stopped between keeping it and sending it.
    w.sent.length = 0;
    await w.pass(3);
    expect(w.said()).toEqual([['Fallen: XRP', 'It matches now: 24h −6%.']]);
  });

  // Catches: somebody else's watchlist, or the whole market in place of a list that can't be read.
  it('looks only through their own list where the scan asks for it', async () => {
    const lists: Record<string, ReadonlySet<string> | null> = { u: new Set(['ETH-PERP']), v: null };
    const w = world({ watchlist: async (user) => lists[user] ?? null });
    const ask: ScanAsk = { ...FALLEN, which: 'list' };
    await w.watch.watch('u', { scanId: 'a', name: 'Mine', ask });
    await w.watch.watch('v', { scanId: 'a', name: 'Unread', ask });
    await w.pass(1);
    w.moves['XRP-PERP'] = -0.06;
    w.moves['ETH-PERP'] = -0.06;
    await w.pass(2);
    expect(w.sent.map((one) => [one.userId, one.params?.['markets']])).toEqual([['u', 'ETH']]);
  });
});

// Catches: the service judging another number than the scanner shows, prices of before taken for prices of now, and a part that didn't come taken for zero.
it('reads the same public answers as the desk', async () => {
  const asOf = new Date(T0).toISOString();
  const hours = Array.from({ length: 25 }, (_, i) => new Date(Date.parse('2026-12-31T12:00:00Z') - (24 - i) * 3_600_000).toISOString());
  const flat = hours.map(() => '100');
  let rsi = true;
  const answers: Record<string, unknown> = {
    '/api/v1/venue/market-states': {
      asOf,
      venueId: 'v',
      value: {
        venue: { id: 'v', displayName: 'V' },
        test: true,
        markets: [
          {
            symbol: 'ETH-PERP',
            kind: 'perpetual',
            baseAsset: 'ETH',
            quoteAsset: 'USDC',
            tickSize: '0.1',
            priceSignificantFigures: null,
            lotSize: '0.01',
            status: 'trading',
            session: { known: false },
            listing: { opensAt: asOf, delistsAt: null, routing: 'show', open: true, delisted: false },
            funding: { rate: '0.0000125', intervalSeconds: 3600, nextFundingAt: '2026-12-31T13:00:00.000Z' },
            openInterest: '42000000',
          },
        ],
      },
    },
    '/api/v1/venue/tickers': {
      asOf,
      venueId: 'v',
      test: true,
      value: {
        'ETH-PERP': {
          symbol: 'ETH-PERP',
          mark: '94',
          open: '100',
          quoteVolume: '9000000',
          baseVolume: null,
          high: null,
          low: null,
          spread: null,
          bid: null,
          ask: null,
          last: null,
        },
      },
    },
    '/trpc/facts.dayLines': {
      result: {
        data: {
          kept: true,
          lines: { 'ETH-PERP': { readAt: asOf, openAt: hours, open: flat, high: flat, low: flat, close: flat, volume: flat } },
        },
      },
    },
  };
  const read = createMarketLook({
    baseUrl: 'http://trade/',
    clock: () => T0,
    fetchImpl: (async (url: string) => {
      const path = new URL(url).pathname;
      if (path === '/trpc/facts.hourlyRsi')
        return Response.json({
          result: {
            data: TRADE_HOURLY_RSI.output.parse({
              kept: true,
              markets: rsi ? { 'ETH-PERP': { closedAt: '2026-12-31T12:00:00.000Z', rsi: 28.5 } } : {},
            }),
          },
        });
      return Response.json(answers[path] ?? {}, { status: answers[path] ? 200 : 404 });
    }) as typeof fetch,
  });
  const ask: ScanAsk = { ...FALLEN, when: [{ of: 'rsi', way: 'below', than: 30 }] };
  const row = (await read([ask]))!.rows(1, false)[0]!;
  expect(row).toMatchObject({ id: 'ETH-PERP', rsi: 28.5, open: '42000000', volumeChange: 0 });
  expect(Number(row.day)).toBeCloseTo(-0.06, 12);
  expect(row.funding).toBeCloseTo(0.1095, 10);
  rsi = false;
  expect((await read([ask]))!.rows(1, false)[0]!.rsi).toBeNull();
  answers['/api/v1/venue/tickers'] = { ...(answers['/api/v1/venue/tickers'] as object), asOf: new Date(T0 - 2 * MINUTE).toISOString() };
  expect(await read([ask])).toBeNull();
});
