import { readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { marketMessage, questionBody, readAddress, streamMessage, type Question, type Stream } from './door.js';
import { ADDRESS, FakeExchange } from './fake-exchange.testkit.js';
import * as gives from './index.js';

const PACKAGES = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Every file and outside module the reader loads, followed through the packages' sources. */
function loadedFrom(start: string): { files: string[]; outside: string[] } {
  const files = new Set<string>();
  const outside = new Set<string>();
  const visit = (file: string) => {
    if (files.has(file)) return;
    files.add(file);
    for (const [, spec = ''] of readFileSync(file, 'utf8').matchAll(
      /(?:\bfrom|\bimport|\bimport\s*\(|\brequire\s*\()\s*['"]([^'"]+)['"]/g,
    )) {
      const own = /^@intafaced\/([a-z0-9-]+)(?:\/(.+))?$/.exec(spec);
      if (spec.startsWith('.')) visit(join(dirname(file), spec.replace(/\.js$/, '.ts')));
      else if (own) {
        const manifest = JSON.parse(readFileSync(join(PACKAGES, own[1]!, 'package.json'), 'utf8'));
        const door = manifest.exports[own[2] === undefined ? '.' : `./${own[2]}`] ?? manifest.exports['./*'];
        const target: string = door.default.replace('*', own[2]);
        visit(join(PACKAGES, own[1]!, target.replace('./dist/', 'src/').replace(/\.js$/, '.ts')));
      } else outside.add(spec);
    }
  };
  visit(start);
  return { files: [...files].map((file) => relative(PACKAGES, file)).sort(), outside: [...outside].sort() };
}

it('nothing the reader loads can sign: every import is followed to its end', () => {
  const { files, outside } = loadedFrom(join(PACKAGES, 'address-reader/src/index.ts'));
  expect(outside).toEqual([]);
  expect(files.filter((file) => !file.startsWith('address-reader/'))).toEqual([
    'ledger-client/src/money.ts',
    'venue-hyperliquid/src/wire-json.ts',
  ]);
  // The same walk does find the signer behind the other package's main entry.
  expect(loadedFrom(join(PACKAGES, 'venue-hyperliquid/src/index.ts')).files).toContain('venue-hyperliquid/src/signing.ts');
  expect(Object.keys(gives).sort()).toEqual(['AddressReader', 'AddressReaderError']);
});

it('asks only the closed list, and nothing a caller adds travels with it', () => {
  const extra = { action: { type: 'order' }, nonce: 1, signature: {}, type: 'action' };
  expect(JSON.parse(questionBody({ of: 'money', address: ADDRESS, ...extra } as Question))).toEqual({
    type: 'userAbstraction',
    user: ADDRESS,
  });
  expect(JSON.parse(questionBody({ of: 'spot', address: ADDRESS, ...extra } as Question))).toEqual({
    type: 'spotClearinghouseState',
    user: ADDRESS,
  });
  expect(JSON.parse(questionBody({ of: 'state', address: ADDRESS, dex: 'xyz', ...extra } as Question))).toEqual({
    type: 'clearinghouseState',
    user: ADDRESS,
    dex: 'xyz',
  });
  expect(() => questionBody({ of: 'state', address: ADDRESS, dex: 'bad","x":1' })).toThrow('not a market list’s name');
  expect(
    (['fills', 'slices', 'funding'] as const).map((of) =>
      JSON.parse(questionBody({ of, address: ADDRESS, ...extra, ...(of === 'funding' ? { sinceMs: 5 } : {}) } as Question)),
    ),
  ).toEqual([
    { type: 'userFills', user: ADDRESS, aggregateByTime: true },
    { type: 'userTwapSliceFills', user: ADDRESS },
    { type: 'userFunding', user: ADDRESS, startTime: 5 },
  ]);
  expect(JSON.parse(streamMessage('subscribe', { of: 'paid', address: ADDRESS, ...extra } as Stream))).toEqual({
    method: 'subscribe',
    subscription: { type: 'userFundings', user: ADDRESS },
  });
  expect(JSON.parse(streamMessage('subscribe', { of: 'leverage', address: ADDRESS, coin: 'BTC', ...extra } as Stream))).toEqual({
    method: 'subscribe',
    subscription: { type: 'activeAssetData', user: ADDRESS, coin: 'BTC' },
  });
  for (const of of ['order', 'action', 'approveAgent', '__proto__', 'constructor']) {
    expect(() => questionBody({ of, address: ADDRESS } as never)).toThrow('does not ask this');
    expect(() => streamMessage('subscribe', { of, address: ADDRESS } as never)).toThrow('does not listen to this');
  }
  expect(() => streamMessage('post' as never, { of: 'coins', address: ADDRESS })).toThrow('does not send this');
  expect(JSON.parse(marketMessage('subscribe', { of: 'trades', coin: 'BTC', ...extra }))).toEqual({
    method: 'subscribe',
    subscription: { type: 'trades', coin: 'BTC' },
  });
  expect(() => marketMessage('post' as never, { of: 'trades', coin: 'BTC' })).toThrow('does not send this');
});

it('takes only an address for an address, and never says in an error what was typed', () => {
  expect(readAddress(` ${ADDRESS.toUpperCase().replace('0X', '0x')} `)).toBe(ADDRESS);
  for (const typed of ['', '0x12', `${ADDRESS}0`, `${ADDRESS}","type":"x`, 'vitalik.eth', 7, null]) {
    expect(readAddress(typed)).toBeNull();
    expect(() => questionBody({ of: 'role', address: typed } as never)).toThrow(/^not an address$/);
    expect(() => streamMessage('subscribe', { of: 'orders', address: typed } as never)).toThrow(/^not an address$/);
  }
});

it('every read goes to one of two fixed addresses', async () => {
  const exchange = new FakeExchange([{ coins: [] }]);
  const reader = new gives.AddressReader({
    ...exchange,
    allowance: {
      room: async () => undefined,
      spent: () => undefined,
      held: () => undefined,
      quiet: async () => undefined,
      said: () => undefined,
    },
  });
  await reader.account(ADDRESS);
  expect(exchange.urls).toEqual(['wss://api.hyperliquid.xyz/ws']);
  expect(new Set(exchange.asked.map(({ url }) => url))).toEqual(new Set(['https://api.hyperliquid.xyz/info']));
});
