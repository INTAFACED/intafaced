import { afterEach, expect, it, vi } from 'vitest';
import { httpLedgerOperator } from './admin-api.js';

// The edge must never turn an unconfirmed freeze into a 200
// (control-plane.ts, the ledger freeze route).

afterEach(() => vi.unstubAllGlobals());

function reply(body: ReadableStream<Uint8Array> | string, status: number): void {
  vi.stubGlobal('fetch', async () => new Response(body, { status, headers: { 'content-type': 'application/json' } }));
}

it('returns a gateway failure when the ledger freeze reply is cut short', async () => {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.error(new DOMException('Timed out reading response', 'TimeoutError'));
    },
  });
  reply(body, 200);
  const call = httpLedgerOperator('http://ledger.test', 1000);
  expect(await call('/operator/freeze', 'POST', 'Bearer test', { reason: 'TEST halt' })).toMatchObject({
    status: 502,
    body: { code: 'edge.ledger_unavailable' },
  });
});

it('returns a gateway failure when a 200 freeze reply is not JSON', async () => {
  reply('{"frozen":tr', 200);
  const call = httpLedgerOperator('http://ledger.test', 1000);
  expect(await call('/operator/freeze', 'POST', 'Bearer test', { reason: 'TEST halt' })).toMatchObject({
    status: 502,
    body: { code: 'edge.ledger_unavailable' },
  });
});

it('keeps a refusal status when its body is not JSON', async () => {
  reply('upstream refused', 409);
  const call = httpLedgerOperator('http://ledger.test', 1000);
  expect(await call('/operator/freeze', 'POST', 'Bearer test', { reason: 'TEST halt' })).toEqual({ status: 409, body: {} });
});

it('passes a confirmed freeze through unchanged', async () => {
  reply(JSON.stringify({ frozen: true, actor: 'op-1' }), 200);
  const call = httpLedgerOperator('http://ledger.test', 1000);
  expect(await call('/operator/freeze', 'POST', 'Bearer test', { reason: 'TEST halt' })).toEqual({
    status: 200,
    body: { frozen: true, actor: 'op-1' },
  });
});
