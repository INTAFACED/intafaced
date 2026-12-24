import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { exchangeErrorSchema } from '@intafaced/exchange-contract';
import { bootTrade } from './__tests__/entry.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const SECRET = 'error-leak-test-secret-at-least-32-chars-012345';
const ALICE = '11111111-1111-4111-8111-111111111111';
const MARKET_ID = '00000000-0000-4000-8000-000000000001';
const FIXED_INTERNAL_ERROR = {
  code: 'ExchangeError',
  message: 'Internal server error',
  intafacedCode: 'trade.internal_error',
};

function signedHeaders(scopes = ['trade:read', 'trade:write']): Record<string, string> {
  const principal: Principal = {
    sub: ALICE,
    userId: ALICE,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes,
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
  };
  const raw = encodePrincipal(principal);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
    'x-intafaced-region': 'DE',
    'content-type': 'application/json',
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('service error handler keeps database error text out of 500 responses', () => {
  it('returns fixed 500 text, logs safe error fields, and preserves 4xx on the booted service', async () => {
    const DB_MARKETS_SENTINEL = 'PG_ERR_MARKETS: permission denied for table trade.markets';
    const DB_FILLS_SENTINEL = 'PG_ERR_FILLS: relation "trade.fills" does not exist';
    let mode: 'boot' | 'fail-markets' | 'fail-fills' = 'boot';
    const fakeMarketRow = {
      id: MARKET_ID,
      symbol: 'BTC/USDT',
      base_asset: 'BTC',
      quote_asset: 'USDT',
      kind: 'spot',
      asset_class: 'crypto',
      schedule: '24/7',
      status: 'active',
      tick_size: '0.01',
      lot_size: '0.0001',
      min_qty: '0.0001',
      max_qty: null,
      min_notional: '1',
      maker_fee_bps: 10,
      taker_fee_bps: 20,
      price_decimals: 2,
      qty_decimals: 4,
      created_at: new Date(TEST_NOW_MS),
      updated_at: new Date(TEST_NOW_MS),
    };

    const booted = await bootTrade(
      { APP_ENV: 'test' },
      {
        onQuery: (text) => {
          if (mode === 'fail-markets' && text.includes('trade.markets')) {
            throw Object.assign(new Error(DB_MARKETS_SENTINEL), {
              code: '42501',
              detail: 'PG_SECRET_ROW_DETAIL',
              query: 'SELECT * FROM trade.markets',
            });
          }
          if (mode === 'fail-fills') {
            if (text.includes('trade.markets')) return [fakeMarketRow];
            if (text.includes('trade.fills')) {
              throw Object.assign(new Error(DB_FILLS_SENTINEL), {
                code: '42P01',
                detail: 'PG_SECRET_FILLS_DETAIL',
                query: 'SELECT market_id, MAX(sequence) FROM trade.fills',
              });
            }
          }
          return undefined;
        },
      },
    );

    try {
      mode = 'fail-markets';
      const marketsRes = await booted.request('/api/v1/markets?limit=5');
      const marketsText = await marketsRes.text();
      expect(marketsRes.status).toBe(500);
      expect(marketsText).not.toContain(DB_MARKETS_SENTINEL);
      expect(marketsText).not.toContain('PG_SECRET_ROW_DETAIL');
      expect(marketsText).not.toContain('trade.markets');
      expect(marketsText).not.toContain('42501');
      expect(JSON.parse(marketsText)).toEqual(FIXED_INTERNAL_ERROR);
      expect(exchangeErrorSchema.safeParse(JSON.parse(marketsText)).success).toBe(true);
      const marketsLogJson = JSON.stringify(booted.errorLogs);
      expect(marketsLogJson).toContain(JSON.stringify(DB_MARKETS_SENTINEL));
      expect(marketsLogJson).toContain('42501');
      expect(marketsLogJson).not.toContain('PG_SECRET_ROW_DETAIL');
      expect(marketsLogJson).not.toContain('SELECT * FROM trade.markets');

      booted.errorLogs.length = 0;
      mode = 'fail-fills';
      const fillsRes = await booted.request('/api/v1/trades/BTC%2FUSDT?limit=5');
      const fillsText = await fillsRes.text();
      expect(fillsRes.status).toBe(500);
      expect(fillsText).not.toContain(DB_FILLS_SENTINEL);
      expect(fillsText).not.toContain('PG_SECRET_FILLS_DETAIL');
      expect(fillsText).not.toContain('trade.fills');
      expect(fillsText).not.toContain('42P01');
      expect(JSON.parse(fillsText)).toEqual(FIXED_INTERNAL_ERROR);
      const fillsLogJson = JSON.stringify(booted.errorLogs);
      expect(fillsLogJson).toContain(JSON.stringify(DB_FILLS_SENTINEL));
      expect(fillsLogJson).toContain('42P01');
      expect(fillsLogJson).not.toContain('PG_SECRET_FILLS_DETAIL');

      const badJson = await booted.request('/api/v1/orders', {
        method: 'POST',
        headers: signedHeaders(),
        body: '{not-valid-json',
      });
      expect(badJson.status).toBe(400);
      const badJsonBody = await badJson.json();
      expect(badJsonBody).toEqual({
        code: 'BadRequest',
        message: 'Invalid request',
        intafacedCode: 'trade.invalid_request',
      });
      expect(exchangeErrorSchema.safeParse(badJsonBody).success).toBe(true);
    } finally {
      await booted.close();
    }
  }, 60_000);
});
