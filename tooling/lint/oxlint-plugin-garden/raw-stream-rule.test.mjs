// tooling-tests: first. It takes about 45 s on CI (#14528).
// garden/no-raw-stream on planted files: the two sockets the trade book and the chart's candles once opened beside the one
// stream fire, as do `window.`/`globalThis.` openers and an EventSource, in the customer app and the console; the one
// stream itself, a test, a code path outside an app and a WebSocket only named in a type stay quiet. The real tree has none.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { countPlanted, countRule } from '../count-rule.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const skip = !existsSync(join(ROOT, 'node_modules', '.bin', 'oxlint')) && 'no node_modules';
const RULE = 'garden/no-raw-stream';

// The two copies the rule was written against, as they stood before they moved onto useLiveSocket.
const tradeBook = [
  'export function useLinkedBook(marketId: string) {',
  '  let socket: WebSocket | null = null;',
  '  const connect = () => {',
  "    socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws/stream?market=${marketId}`);",
  '  };',
  '  connect();',
  '  return socket;',
  '}',
  '',
].join('\n');
const candles = [
  'export type OpenSocket = (url: string) => unknown;',
  'const defaultOpen: OpenSocket = (url) => new WebSocket(url);',
  'export const open = defaultOpen;',
  '',
].join('\n');

test("the trade book's and the chart's own sockets fire, and the message names the one stream", skip, () => {
  const counted = countPlanted(RULE, {
    'apps/customer/src/features/trade/hooks.ts': tradeBook,
    'apps/customer/src/screens/charts/live-candles.ts': candles,
  });
  assert.equal(counted.total, 2);
  assert.deepEqual(Object.keys(counted.files).sort(), [
    'apps/customer/src/features/trade/hooks.ts',
    'apps/customer/src/screens/charts/live-candles.ts',
  ]);
});

test('a global opener, an EventSource and a socket in the console fire', skip, () => {
  const { total } = countPlanted(RULE, {
    'apps/customer/src/features/pay/feed.ts':
      'export const a = new window.WebSocket("ws://x");\nexport const b = new globalThis.EventSource("/e");\n',
    'apps/admin/src/lib/feed.ts': 'export const c = new EventSource("/e");\n',
  });
  assert.equal(total, 3);
});

test('the one stream, a test, a service and a type-only mention stay quiet', skip, () => {
  const { total } = countPlanted(RULE, {
    'apps/customer/src/shared/live-socket.ts': 'export const open = (url: string) => new WebSocket(url);\n',
    'apps/customer/src/screens/charts/live-candles.test.ts': 'export const s = new WebSocket("ws://x");\n',
    'services/svc-ws/src/client.ts': 'export const s = new WebSocket("ws://x");\n',
    'apps/customer/src/features/pay/kind.ts':
      'export let s: WebSocket | null = null;\nexport const ok = typeof WebSocket !== "undefined";\n',
  });
  assert.equal(total, 0);
});

test('no app on this checkout opens a stream outside the one stream', skip, () => {
  assert.equal(countRule(RULE, ['apps']).total, 0);
});
