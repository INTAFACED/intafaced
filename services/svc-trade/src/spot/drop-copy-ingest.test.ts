import { afterEach, describe, expect, it, vi } from 'vitest';
import { verifyServiceHeaders } from '@intafaced/contracts';
import { HOUSE_MM_API_KEY_ID } from './auth-attribution.js';
import { FIX_DROP_COPY_FILL } from '@intafaced/contracts/fix-procedures';
import {
  DROP_COPY_SOURCE_LIQUIDATION,
  DROP_COPY_SOURCE_REST,
  DROP_COPY_SOURCE_RFQ,
  createDropCopyIngestClient,
  dropCopySourceForBookOrder,
  fireDropCopyFill,
  NoopDropCopyIngest,
  type DropCopyFillWire,
  type DropCopyIngestPort,
} from './drop-copy-ingest.js';
import { tradeEnvOf } from '../__tests__/entry.js';

const SECRET = 'test-internal-service-secret-32ch!!';

const restFill = (): DropCopyFillWire => ({
  fillId: 'fill-7',
  orderId: 'ord-1',
  userId: 'user-1',
  marketId: 'BTC/USDT',
  side: 'buy',
  price: '100.25',
  qty: '1.50',
  quoteAmount: '150.375',
  feeAsset: 'USDT',
  feeAmount: '0.15',
  cumQty: '2.50',
  leavesQty: '0.50',
  avgPx: '100.15',
  sequence: 11,
  ts: '2026-09-18T00:00:00.000Z',
  source: DROP_COPY_SOURCE_REST,
});

describe('dropCopySourceForBookOrder', () => {
  it('API-key place is rest; session-only is omitted; house-mm is not rest', () => {
    expect(dropCopySourceForBookOrder({ apiKeyId: 'key-7' })).toBe(DROP_COPY_SOURCE_REST);
    expect(dropCopySourceForBookOrder({ apiKeyId: 'key-7' })).not.toBe('ui');
    expect(dropCopySourceForBookOrder({ apiKeyId: 'key-7' })).not.toBe('ws');
    expect(dropCopySourceForBookOrder({ apiKeyId: null })).toBeNull();
    expect(dropCopySourceForBookOrder({ apiKeyId: '   ' })).toBeNull();
    expect(dropCopySourceForBookOrder({ apiKeyId: HOUSE_MM_API_KEY_ID })).toBeNull();
    expect(dropCopySourceForBookOrder({ apiKeyId: 'key-7' })).not.toBe(DROP_COPY_SOURCE_LIQUIDATION);
    expect(dropCopySourceForBookOrder({ apiKeyId: 'key-7' })).not.toBe(DROP_COPY_SOURCE_RFQ);
  });
});

/** svc-fix's answer to an accepted fill (its wire replay). */
const ACCEPTED = '{"ok":true,"delivered":1,"included":["rest"]}';

describe('createDropCopyIngestClient', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function posted(): string[] {
    const bodies: string[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      bodies.push(String(init.body));
      return new Response(ACCEPTED, { status: 200 });
    });
    return bodies;
  }

  it('serialises money as decimal strings and never JSON numbers', async () => {
    const bodies = posted();
    await createDropCopyIngestClient('http://svc-fix.example:8080', SECRET).postFill(restFill());
    const body = bodies[0]!;
    expect(body).toBeDefined();
    const parsed = JSON.parse(body) as Record<string, unknown>;
    expect(parsed).toEqual({ ...restFill() });
    expect(Object.keys(parsed)).toEqual(Object.keys(FIX_DROP_COPY_FILL.input.shape).filter((k) => k in parsed));
    expect(parsed.source).toBe('rest');
    expect(parsed.price).toBe('100.25');
    expect(parsed.qty).toBe('1.50');
    expect(parsed.quoteAmount).toBe('150.375');
    expect(parsed.feeAmount).toBe('0.15');
    expect(typeof parsed.price).toBe('string');
    expect(typeof parsed.qty).toBe('string');
    expect(typeof parsed.quoteAmount).toBe('string');
    expect(typeof parsed.feeAmount).toBe('string');
    expect(body).not.toMatch(/"price"\s*:\s*\d/);
    expect(body).not.toMatch(/"qty"\s*:\s*\d/);
    expect(body).not.toMatch(/"quoteAmount"\s*:\s*\d/);
    expect(body).not.toMatch(/"feeAmount"\s*:\s*\d/);
  });

  it('never posts IEEE money or a forbidden source', async () => {
    const bodies = posted();
    const client = createDropCopyIngestClient('http://svc-fix.example:8080', SECRET);
    await expect(client.postFill({ ...restFill(), price: 100.25 as unknown as string })).resolves.toBeUndefined();
    await expect(client.postFill({ ...restFill(), source: 'ui' as DropCopyFillWire['source'] })).resolves.toBeUndefined();
    await expect(client.postFill({ ...restFill(), source: 'ws' as DropCopyFillWire['source'] })).resolves.toBeUndefined();
    await expect(client.postFill({ ...restFill(), source: 'fix' as DropCopyFillWire['source'] })).resolves.toBeUndefined();
    await expect(client.postFill({ ...restFill(), source: 'algo' as DropCopyFillWire['source'] })).resolves.toBeUndefined();
    await expect(client.postFill({ ...restFill(), source: 'broker' as DropCopyFillWire['source'] })).resolves.toBeUndefined();
    expect(bodies).toEqual([]);
  });

  it('rfq and liquidation post when money is strings', async () => {
    const bodies = posted();
    const client = createDropCopyIngestClient('http://svc-fix.example:8080', SECRET);
    await client.postFill({ ...restFill(), source: DROP_COPY_SOURCE_RFQ });
    await client.postFill({ ...restFill(), source: DROP_COPY_SOURCE_LIQUIDATION });
    expect(bodies).toHaveLength(2);
    expect(JSON.parse(bodies[0]!).source).toBe('rfq');
    expect(JSON.parse(bodies[1]!).source).toBe('liquidation');
  });

  it("a refusal or a reply off svc-fix's record throws, for fireDropCopyFill to log", async () => {
    vi.stubGlobal('fetch', async () => new Response('{"ok":false,"error":{"code":"forbidden","message":"x"}}', { status: 403 }));
    await expect(createDropCopyIngestClient('http://svc-fix.example:8080', SECRET).postFill(restFill())).rejects.toThrow(
      'drop-copy ingest refused (403)',
    );
    vi.stubGlobal('fetch', async () => new Response('{"ok":true}', { status: 200 }));
    await expect(createDropCopyIngestClient('http://svc-fix.example:8080', SECRET).postFill(restFill())).rejects.toThrow();
  });
});

describe('createDropCopyIngestClient', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('blank URL does not fetch', async () => {
    let fetched = 0;
    vi.stubGlobal('fetch', async () => {
      fetched += 1;
      return new Response('nope', { status: 500 });
    });
    for (const url of ['', '   ']) {
      const client = createDropCopyIngestClient(url, SECRET);
      await expect(client.postFill(restFill())).resolves.toBeUndefined();
    }
    expect(fetched).toBe(0);
  });

  it('POSTs HMAC-bound raw JSON to /internal/drop-copy/fills', async () => {
    const calls: Array<{ url: string; body: string; headers: Record<string, string> }> = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const body = String(init.body);
      const headers = init.headers as Record<string, string>;
      calls.push({ url: String(url), body, headers });
      expect(init.method).toBe('POST');
      const verified = verifyServiceHeaders(headers, SECRET, {
        rawBody: { retained: true, bytes: Buffer.from(body, 'utf8') },
        mode: 'require',
      });
      expect(verified.service).toBe('svc-trade');
      expect(verified.scheme).toBe('v2');
      expect(verified.rejected).toBeNull();
      return new Response(ACCEPTED, { status: 200 });
    });
    const client = createDropCopyIngestClient('http://svc-fix.example:8080', SECRET);
    await client.postFill(restFill());
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('http://svc-fix.example:8080/internal/drop-copy/fills');
    // The bytes the record sends: the same fields in the same order, the order's totals after the fee, sequence last.
    expect(calls[0]!.body).toBe(
      '{"fillId":"fill-7","orderId":"ord-1","userId":"user-1","marketId":"BTC/USDT","side":"buy","price":"100.25","qty":"1.50","quoteAmount":"150.375","feeAsset":"USDT","feeAmount":"0.15","cumQty":"2.50","leavesQty":"0.50","avgPx":"100.15","ts":"2026-09-18T00:00:00.000Z","source":"rest","sequence":11}',
    );
    expect(JSON.parse(calls[0]!.body).source).toBe('rest');
    expect(calls[0]!.body).not.toContain('"ui"');
  });

  it('does not fetch when encode refuses IEEE money', async () => {
    let fetched = 0;
    vi.stubGlobal('fetch', async () => {
      fetched += 1;
      return new Response('ok', { status: 200 });
    });
    const client = createDropCopyIngestClient('http://svc-fix.example:8080', SECRET);
    await client.postFill({ ...restFill(), qty: 1.5 as unknown as string });
    expect(fetched).toBe(0);
  });
});

describe('fireDropCopyFill', () => {
  it('swallows ingest failure so settle is not unwound', async () => {
    const port: DropCopyIngestPort = {
      postFill: async () => {
        throw new Error('fix down');
      },
    };
    await expect(fireDropCopyFill(port, 'fill-7', restFill())).resolves.toBeUndefined();
    await expect(fireDropCopyFill(new NoopDropCopyIngest(), 'fill-7', restFill())).resolves.toBeUndefined();
  });

  it("posts nothing and does not throw when the order's totals cannot be read from the book", async () => {
    const posted: DropCopyFillWire[] = [];
    const port: DropCopyIngestPort = {
      postFill: async (fill) => {
        posted.push(fill);
      },
    };
    const unreadable = async (): Promise<DropCopyFillWire> => {
      throw new Error('the book has no totals for order ord-1');
    };
    await expect(fireDropCopyFill(port, 'fill-7', unreadable)).resolves.toBeUndefined();
    expect(posted).toHaveLength(0);
    await fireDropCopyFill(port, 'fill-7', async () => restFill());
    expect(posted).toEqual([restFill()]);
  });
});

describe('spot settle and convert hitch sources (call-site pin)', () => {
  it('fillSettled hitch uses book-order rest; convert hitch is rfq; ui/ws/fix/algo/broker never sent', () => {
    // What the settle paths send is proven where they run: a book fill hitches as rest and never ui
    // (trade-service.test.ts 'API-key place fill hitches drop-copy as rest; never ui'), a convert as rfq
    // (convert-settle.money.test.ts 'convertQuote then convertExecute binds exact in/out; one fill post; balances move'),
    // and the entry builds the client from the URL (index.boot.test.ts 'builds the drop-copy ingest client ...').
    // Here: the URL the entry reads has no default of its own, least of all a local one.
    expect(tradeEnvOf({}).TRADE_FIX_DROPCOPY_INGEST_URL).toBe('');
    expect(tradeEnvOf({ TRADE_FIX_DROPCOPY_INGEST_URL: 'http://drop-copy.test' }).TRADE_FIX_DROPCOPY_INGEST_URL).toBe(
      'http://drop-copy.test',
    );
  });
});
