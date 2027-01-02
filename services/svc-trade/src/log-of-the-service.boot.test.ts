import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import { startTestVenueServer } from '@intafaced/venue-sim';
import { bootTrade } from './__tests__/entry.js';

const KEY = 'made-up-key-0123456789abcdef';
const BOOT_MS = 120_000;
const servers: http.Server[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
});

/** What the service says on its way out when nobody caught this error, and what it ends with. */
function endsWith(error: unknown, before: readonly NodeJS.UncaughtExceptionListener[]) {
  const mine = process.listeners('uncaughtException').filter((one) => !before.includes(one));
  const said: string[] = [];
  const write = vi.spyOn(process.stderr, 'write').mockImplementation((text) => (said.push(String(text)), true));
  const exit = vi.spyOn(process, 'exit').mockReturnValue(undefined as never);
  for (const listener of mine) listener(error as Error, 'uncaughtException');
  const codes = exit.mock.calls.map(([code]) => code);
  write.mockRestore();
  exit.mockRestore();
  for (const listener of mine) process.off('uncaughtException', listener);
  return { said: said.join(''), codes };
}

it(
  'a node that refuses is named in the log by its host alone, and so it is when the service ends over it',
  async () => {
    const node = http.createServer((_req, res) => res.writeHead(429).end('slow down'));
    servers.push(node);
    await new Promise<void>((done) => node.listen(0, '127.0.0.1', done));
    const host = `127.0.0.1:${(node.address() as AddressInfo).port}`;
    const { server, url } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 });
    servers.push(server);
    const lines: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation((text) => (lines.push(String(text)), true));
    const before = process.listeners('uncaughtException');
    const booted = await bootTrade({
      APP_ENV: 'test',
      TRADE_USER_VENUE_URL: url,
      TRADE_VENUE_BALANCE_WATCH_INTERVAL_MS: '1000',
      TRADE_WALLET_WATCH_RPC_URL: `http://${host}/v2/${KEY}`,
      TRADE_WALLET_WATCH_CHAIN_ID: '84532',
      TRADE_WALLET_WATCH_TOKENS: 'USDC:0x00000000000000000000000000000000000000aa:6',
      TRADE_WALLET_WATCH_CONFIRMATIONS: '1',
    });
    try {
      const ofTheWatch = () => lines.filter((one) => one.includes('trade.wallet_arrival_watch.tick_failed'));
      await vi.waitFor(() => expect(ofTheWatch()).not.toEqual([]), { timeout: 30_000, interval: 100 });
      expect(JSON.parse(ofTheWatch()[0]!).message).toContain(`http://${host}`);
      expect(lines.join('')).not.toContain(KEY);
    } finally {
      await booted.close();
      vi.restoreAllMocks();
    }
    const address = `http://${host}/v2/${KEY}`;
    const { said, codes } = endsWith(Object.assign(new Error(`asked ${address}`, { cause: new Error(address) }), { url: address }), before);
    expect(said).toContain(`asked http://${host}`);
    expect(said).not.toContain(KEY);
    expect(codes).toEqual([1]);
  },
  BOOT_MS,
);

it(
  'a start that fails says no more than that',
  async () => {
    const before = process.listeners('uncaughtException');
    const address = `postgres://svc_trade:${KEY}@127.0.0.1:5432/trade`;
    const failed = await bootTrade(
      { APP_ENV: 'test' },
      {
        onQuery: (text) => {
          if (text.includes('trade.markets')) throw Object.assign(new Error(`no answer from ${address}`), { input: address });
          return undefined;
        },
      },
    ).catch((error: unknown) => error);
    const { said, codes } = endsWith(failed, before);
    expect(said).toContain('trade schema is missing');
    expect(said).toContain('no answer from postgres://127.0.0.1:5432');
    expect(said).not.toContain(KEY);
    expect(codes).toEqual([1]);
  },
  BOOT_MS,
);
