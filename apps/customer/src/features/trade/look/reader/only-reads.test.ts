import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { readAccount } from './account';
import { INFO_URL, LookFailed, questionBody } from './door';

const ADDRESS = '0x00000000000000000000000000000000000a11ce';

afterEach(() => vi.unstubAllGlobals());

it('loads nothing but its own two files, so nothing it can reach signs or sends', () => {
  const files = readdirSync(__dirname).filter((file) => !file.endsWith('.test.ts'));
  expect(files.sort()).toEqual(['account.ts', 'door.ts']);
  const loads = files.flatMap((file) =>
    [...readFileSync(join(__dirname, file), 'utf8').matchAll(/(?:\bfrom|\bimport|\bimport\s*\(|\brequire\s*\()\s*['"]([^'"]+)['"]/g)].map(
      ([, spec]) => spec,
    ),
  );
  expect(loads).toEqual(['./door']);
});

it('asks only the closed list, and nothing a caller adds travels with it', () => {
  const extra = { nonce: 1, signature: {}, action: { type: 'order' } };
  expect(JSON.parse(questionBody({ type: 'perpDexs', user: ADDRESS, ...extra } as never))).toEqual({ type: 'perpDexs' });
  expect(JSON.parse(questionBody({ type: 'clearinghouseState', user: ADDRESS, dex: 'xyz', ...extra } as never))).toEqual({
    type: 'clearinghouseState',
    user: ADDRESS,
    dex: 'xyz',
  });
  expect(JSON.parse(questionBody({ type: 'frontendOpenOrders', user: ADDRESS, ...extra } as never))).toEqual({
    type: 'frontendOpenOrders',
    user: ADDRESS,
    dex: 'ALL_DEXS',
  });
  for (const type of ['order', 'approveAgent', 'userFills', '__proto__'])
    expect(() => questionBody({ type, user: ADDRESS, ...extra } as never)).toThrow('does not ask this');
  for (const user of ['0xabc', `${ADDRESS}00`, ADDRESS.toUpperCase(), '', 7])
    expect(() => questionBody({ type: 'frontendOpenOrders', user } as never)).toThrow('not an address');
});

it('sends every question to the one address that only answers, with no cookie, referrer or redirect', async () => {
  const sent: [string, RequestInit][] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    sent.push([url, init]);
    return new Response(JSON.stringify(String(init.body).includes('clearinghouse') ? { assetPositions: [] } : []));
  });
  await readAccount(ADDRESS, new AbortController().signal);
  expect(new URL(INFO_URL).pathname).toBe('/info');
  expect(sent.map(([url]) => url)).toEqual(sent.map(() => INFO_URL));
  expect(sent.map(([, init]) => JSON.parse(String(init.body)).type).sort()).toEqual([
    'clearinghouseState',
    'frontendOpenOrders',
    'perpDexs',
  ]);
  for (const [, init] of sent)
    expect(init).toMatchObject({
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
    });
});

const position = (over: object) => ({
  type: 'oneWay',
  position: {
    coin: 'BTC',
    szi: '0.5',
    entryPx: '90000.0',
    positionValue: '45500.0',
    unrealizedPnl: '500.0',
    liquidationPx: '60000.0',
    leverage: { type: 'cross', value: 10 },
    ...over,
  },
});
const order = (over: object) => ({
  coin: 'BTC',
  side: 'A',
  limitPx: '95000.0',
  sz: '0.1',
  oid: 1,
  timestamp: 1,
  isTrigger: false,
  triggerPx: '0.0',
  orderType: 'Limit',
  reduceOnly: false,
  isPositionTpsl: false,
  ...over,
});
function answers(said: (question: { type: string; dex?: string }) => unknown) {
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const answer = said(JSON.parse(String(init.body)));
    return answer instanceof Response ? answer : new Response(JSON.stringify(answer));
  });
  return readAccount(ADDRESS, new AbortController().signal);
}

it('reads the positions of every market list, and its orders newest first', async () => {
  const read = await answers(({ type, dex }) => {
    if (type === 'perpDexs') return [null, { name: 'xyz' }];
    if (type === 'spotMeta')
      return {
        tokens: [
          { index: 0, name: 'USDC' },
          { index: 9, name: 'HYPE' },
        ],
        universe: [{ index: 107, name: '@107', tokens: [9, 0] }],
      };
    if (type === 'frontendOpenOrders')
      return [
        order({}),
        order({ oid: 2, timestamp: 2, isTrigger: true, triggerPx: '80000.0', orderType: 'Stop Market', isPositionTpsl: true, sz: '0.0' }),
        order({ oid: 3, timestamp: 3, isTrigger: true, triggerPx: '99000.0', orderType: 'Take Profit Limit', reduceOnly: true }),
        order({ oid: 4, timestamp: 4, coin: '@107', side: 'B' }),
      ];
    return {
      assetPositions: dex
        ? [position({ coin: 'xyz:TSLA', szi: '-3', liquidationPx: null, leverage: { type: 'isolated', value: 5 } })]
        : [position({})],
    };
  });
  expect(read.positions).toEqual([
    {
      coin: 'BTC',
      side: 'long',
      size: '0.5',
      value: '45500.0',
      entry: '90000.0',
      result: '500.0',
      liquidation: '60000.0',
      leverage: 10,
      margin: 'cross',
    },
    {
      coin: 'xyz:TSLA',
      side: 'short',
      size: '3',
      value: '45500.0',
      entry: '90000.0',
      result: '500.0',
      liquidation: null,
      leverage: 5,
      margin: 'isolated',
    },
  ]);
  expect(read.orders.map(({ id, coin, side, kind, price, size, closes }) => [id, coin, side, kind, price, size, closes])).toEqual([
    ['4', 'HYPE/USDC', 'buy', 'limit', '95000.0', '0.1', false],
    ['3', 'BTC', 'sell', 'target', '99000.0', '0.1', true],
    ['2', 'BTC', 'sell', 'stop', '80000.0', null, true],
    ['1', 'BTC', 'sell', 'limit', '95000.0', '0.1', false],
  ]);
});

it.each([
  ['a list that is busy', new Response('', { status: 429 }), 'busy'],
  ['a list that is down', new Response('', { status: 502 }), 'away'],
  ['an answer that is not one', null, 'unreadable'],
  ['a figure that is not one', { assetPositions: [position({ unrealizedPnl: 'NaN' })] }, 'unreadable'],
])('fails the whole look on %s, and never calls it "no positions"', async (_name, answer, why) => {
  const read = answers(({ type, dex }) =>
    type === 'perpDexs' ? [null, { name: 'xyz' }] : type === 'frontendOpenOrders' ? [] : dex ? answer : { assetPositions: [] },
  );
  await expect(read).rejects.toEqual(new LookFailed(why as 'busy'));
  await expect(read).rejects.toMatchObject({ why });
});
