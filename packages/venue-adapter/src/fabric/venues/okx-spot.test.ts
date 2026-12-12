import { describe, expect, it } from 'vitest';
import { formatAmount } from '@intafaced/ledger-client/money';
import { type VenueCredentials } from '@intafaced/venue-contracts';
import type { HttpPort, HttpRequestInit, HttpResponse } from '../transport.js';
import { OkxSpotTrade } from './okx-spot.js';

class FakeHttp implements HttpPort {
  readonly requests: string[] = [];
  readonly calls: Array<{ method: 'GET' | 'POST'; url: string; init?: HttpRequestInit }> = [];
  constructor(
    private readonly responder: (url: string, method?: 'GET' | 'POST', init?: HttpRequestInit) => HttpResponse | Promise<HttpResponse>,
  ) {}
  async get(url: string, init?: HttpRequestInit): Promise<HttpResponse> {
    this.requests.push(url);
    this.calls.push({ method: 'GET', url, init });
    return this.responder(url, 'GET', init);
  }
  async post(url: string, init?: HttpRequestInit): Promise<HttpResponse> {
    this.requests.push(url);
    this.calls.push({ method: 'POST', url, init });
    return this.responder(url, 'POST', init);
  }
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse {
  return { status, body, header: (name) => headers[name] ?? headers[name.toLowerCase()] ?? null };
}

const KEYS: VenueCredentials = {
  venueId: 'okx-spot',
  apiKey: 'okx-key',
  apiSecret: 'okx-secret',
  passphrase: 'okx-pass',
  scopes: ['read', 'trade'],
};

const CLOCK = () => Date.parse('2026-08-17T00:00:00.000Z');

function okxOrder(state: string, extra: Record<string, unknown> = {}) {
  return {
    instId: 'BTC-USDT',
    ordId: '1',
    clOrdId: 'abc',
    px: '30000',
    sz: '1',
    accFillSz: '0',
    avgPx: '0',
    state,
    side: 'buy',
    ordType: 'limit',
    cTime: '1700000000000',
    uTime: '1700000000000',
    ...extra,
  };
}

function ack(ordId = '1') {
  return { code: '0', msg: '', data: [{ clOrdId: 'abc', ordId, sCode: '0', sMsg: '' }] };
}

describe('okx-spot — signed trade (FakeHttp, no live network)', () => {
  it('maps known states and throws malformed on unknown', async () => {
    const http = new FakeHttp((_url, method) => {
      if (method === 'POST') return json(200, ack());
      return json(200, { code: '0', msg: '', data: [okxOrder('filled', { accFillSz: '1', avgPx: '30000' })] });
    });
    const filled = await new OkxSpotTrade(KEYS, { http, clock: CLOCK }).fetchOrder('BTC/USDT', 'abc');
    expect(filled.status).toBe('filled');
    expect(formatAmount(filled.filled)).toBe('1');
    expect(formatAmount(filled.remaining)).toBe('0');
    expect(formatAmount(filled.averagePrice!)).toBe('30000');

    const partial = new FakeHttp(() =>
      json(200, { code: '0', msg: '', data: [okxOrder('partially_filled', { accFillSz: '0.4', avgPx: '30000' })] }),
    );
    expect((await new OkxSpotTrade(KEYS, { http: partial, clock: CLOCK }).fetchOrder('BTC/USDT', 'abc')).status).toBe('partially_filled');

    const canceled = new FakeHttp((_url, method) => {
      if (method === 'POST') return json(200, ack());
      return json(200, { code: '0', msg: '', data: [okxOrder('canceled')] });
    });
    const cancelled = await new OkxSpotTrade(KEYS, { http: canceled, clock: CLOCK }).cancelOrder('BTC/USDT', 'abc');
    expect(cancelled.status).toBe('canceled');
    expect(canceled.calls[0]!.url).toContain('/api/v5/trade/cancel-order');

    const unknown = new FakeHttp(() => json(200, { code: '0', msg: '', data: [okxOrder('mmp_canceled')] }));
    await expect(new OkxSpotTrade(KEYS, { http: unknown, clock: CLOCK }).fetchOrder('BTC/USDT', 'abc')).rejects.toMatchObject({
      reason: 'malformed',
    });
  });
});
