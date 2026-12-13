import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createLiveTierClient } from './live-tier.js';

const USER = '11111111-1111-4111-8111-111111111197';
let server: http.Server;
let url: string;

beforeAll(async () => {
  server = http.createServer((_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ userId: USER, status: 'active', kycTier: 'none', tradingCleared: true, archived: false }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

// Catches: the engine reading the raw KYC tier, so an OCO, protection or grid for a trading-cleared person is refused at none while their own session trades.
it('a person cleared by the trading checks alone trades at basic under our engine, as their own session does (#15697)', async () => {
  const live = createLiveTierClient(url, 'TEST-internal-secret-at-least-32-characters-long', undefined);
  expect(await live.tierOf(USER)).toBe('basic');
});
