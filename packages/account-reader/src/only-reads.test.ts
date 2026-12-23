import { readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { questionMessage, streamMessage, type Question, type Stream } from './door.js';
import { ADDRESS, FakeExchange } from './fake-exchange.testkit.js';
import * as entry from './index.js';
import { AccountReader } from './index.js';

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

it('nothing the reader loads can sign, and all of it runs in a browser: every import is followed to its end', () => {
  const { files, outside } = loadedFrom(join(PACKAGES, 'account-reader/src/index.ts'));
  expect(outside).toEqual([]);
  expect(files.filter((file) => !file.startsWith('account-reader/'))).toEqual([
    'ledger-client/src/money.ts',
    'venue-hyperliquid/src/wire-json.ts',
  ]);
  // The same walk does find the signer behind the other package's main entry.
  expect(loadedFrom(join(PACKAGES, 'venue-hyperliquid/src/index.ts')).files).toContain('venue-hyperliquid/src/signing.ts');
});

it('the package gives out the reader and nothing that sends', () => {
  expect(Object.keys(entry).sort()).toEqual(['AccountReader', 'AccountReaderError']);
});

it('asks only the closed list, as a question, and nothing a caller adds travels with it', () => {
  const extra = { action: { type: 'order' }, nonce: 1, signature: {}, request: { type: 'action' } };
  expect(JSON.parse(questionMessage(3, { of: 'role', address: ADDRESS, ...extra } as Question))).toEqual({
    method: 'post',
    id: 3,
    request: { type: 'info', payload: { type: 'userRole', user: ADDRESS } },
  });
  expect(JSON.parse(streamMessage('subscribe', { of: 'price', coin: 'BTC', ...extra } as Stream))).toEqual({
    method: 'subscribe',
    subscription: { type: 'activeAssetCtx', coin: 'BTC' },
  });
  for (const of of ['order', 'action', 'approveAgent', '__proto__', 'constructor'])
    expect(() => questionMessage(1, { of, address: ADDRESS } as never)).toThrow('does not ask this');
  for (const of of ['notification', '__proto__', 'constructor'])
    expect(() => streamMessage('subscribe', { of, address: ADDRESS } as never)).toThrow('does not listen to this');
  expect(() => streamMessage('post' as never, { of: 'price', coin: 'BTC' })).toThrow('does not send this');
});

it.each(['', '0x12', `${ADDRESS}0`, `${ADDRESS}","type":"x`, 'vitalik.eth', 7, null])(
  'refuses %j as an address, before anything is sent',
  (typed) => {
    const exchange = new FakeExchange();
    const reader = new AccountReader({ connect: exchange.connect });
    const nothing = { onAccount() {}, onAway() {} };
    expect(() => reader.follow(typed as string, nothing)).toThrow('not an address');
    expect(AccountReader.address(typed as string)).toBeNull();
    exchange.last.onopen?.();
    expect(exchange.last.sent).toEqual([]);
    reader.close();
  },
);

it('there is one line, to one address, and an address is asked for in small letters', () => {
  const exchange = new FakeExchange();
  const reader = new AccountReader({ connect: exchange.connect });
  reader.follow(` ${ADDRESS.toUpperCase().replace('0X', '0x')} `, { onAccount() {}, onAway() {} });
  exchange.last.onopen?.();
  expect(exchange.sockets.map(({ url }) => url)).toEqual(['wss://api.hyperliquid.xyz/ws']);
  expect(exchange.last.sent.map(({ subscription }) => subscription?.user)).toEqual([ADDRESS, ADDRESS, ADDRESS]);
  reader.close();
});
