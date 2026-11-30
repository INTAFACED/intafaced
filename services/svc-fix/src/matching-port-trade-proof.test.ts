import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { verifyServiceHeaders } from '@intafaced/contracts';
import { createMarketLifecycleAdmissionProof, MATCHING_SUBMIT_ORDER, TRADE_LIFECYCLE_ADMISSION_PROOF } from '@intafaced/exchange-contract';
import type { MatchingOrderCommand } from './command.js';
import { postMatchingSubmit } from './matching-port.js';

/**
 * The TypeScript port's default proof source is svc-trade's lifecycle gate (`TRADE_LIFECYCLE_ADMISSION_PROOF`), as the
 * Java acceptor's is: the order goes to matching on the market svc-trade names, with its proof; a refusal comes back by
 * svc-trade's own code and nothing is posted. svc-trade and matching are loopback stand-ins.
 */
const SECRET = 'b'.repeat(32);
const MARKET_ID = '0b6f3c1e-2a4d-4e8f-9c7b-5d1a2e3f4a5b';
const proof = createMarketLifecycleAdmissionProof(
  {
    marketId: MARKET_ID,
    ruleVersion: 'test.rules.v1',
    instrumentId: 'BTC-USDT',
    instrumentVersion: 'test.instrument.v1',
    state: 'OPEN',
    reasonCategory: 'NORMAL',
    reasonCode: 'trade.lifecycle.ready',
    effectiveAt: '2026-08-25T16:00:00.000Z',
    observedAt: '2026-08-25T16:00:00.000Z',
    lastGoodState: 'OPEN',
    allowedActions: ['PLACE', 'PLACE_POST_ONLY'],
    transitionId: 'test.transition',
    evidenceRefs: ['test.evidence'],
  },
  'PLACE',
);
const command: MatchingOrderCommand = {
  kind: 'new_order_single',
  clOrdId: 'ORD-1',
  beginString: 'FIX.4.4',
  symbol: 'BTC/USDT',
  side: 'buy',
  ordType: 'limit',
  qty: '1.50',
  price: '100.25',
  senderCompId: 'CLIENT',
  tif: 'GTC',
};

type Seen = { url: string; body: string; headers: IncomingMessage['headers'] };
const servers: Server[] = [];

async function stand(answer: (body: string) => { status: number; json: unknown }): Promise<{ url: string; seen: Seen[] }> {
  const seen: Seen[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => (body += chunk));
    req.on('end', () => {
      seen.push({ url: req.url ?? '', body, headers: req.headers });
      const { status, json } = answer(body);
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(json));
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen };
}

afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

const options = (tradeBaseUrl: string, matchingBaseUrl: string) => ({
  tradeBaseUrl,
  matchingBaseUrl,
  compIdAccountJson: '{"CLIENT":"acct-desk"}',
  internalServiceSecret: SECRET,
  s2s: undefined,
});

describe("the TypeScript port asks svc-trade for each order's lifecycle proof", () => {
  it('sends matching the order on the market svc-trade names, with its proof', async () => {
    const trade = await stand(() => ({ status: 200, json: { marketId: MARKET_ID, proof } }));
    const matching = await stand(() => ({ status: 200, json: { accepted: true, sequence: 3 } }));
    const result = await postMatchingSubmit(command, options(trade.url, matching.url));
    expect(result).toEqual({ ok: true, ack: { accepted: true, sequence: 3 } });
    expect(trade.seen).toHaveLength(1);
    expect(trade.seen[0]!.url).toBe(TRADE_LIFECYCLE_ADMISSION_PROOF.path);
    expect(TRADE_LIFECYCLE_ADMISSION_PROOF.input.parse(JSON.parse(trade.seen[0]!.body))).toEqual({
      symbol: 'BTC/USDT',
      action: 'PLACE',
      orderType: 'limit',
    });
    expect(
      verifyServiceHeaders(trade.seen[0]!.headers, SECRET, {
        rawBody: { retained: true, bytes: Buffer.from(trade.seen[0]!.body, 'utf8') },
        mode: 'require',
      }).service,
    ).toBe('svc-fix');
    expect(matching.seen[0]!.url).toBe(`/markets/${MARKET_ID}/orders`);
    const body = MATCHING_SUBMIT_ORDER.input.parse(JSON.parse(matching.seen[0]!.body));
    expect(body.lifecycleProof).toEqual(proof);
  });

  it('a halted market refuses by its own name and nothing reaches matching', async () => {
    const trade = await stand(() => ({ status: 409, json: { code: 'trade.market_halted', message: 'market BTC/USDT is halted' } }));
    const matching = await stand(() => ({ status: 200, json: { accepted: true, sequence: 1 } }));
    const result = await postMatchingSubmit(command, options(trade.url, matching.url));
    expect(result).toEqual({ ok: false, error: { code: 'trade.market_halted', message: 'market BTC/USDT is halted' } });
    expect(matching.seen).toHaveLength(0);
  });

  it('a proof for another market than the one svc-trade named is not sent', async () => {
    const trade = await stand(() => ({ status: 200, json: { marketId: 'another-market', proof } }));
    const matching = await stand(() => ({ status: 200, json: { accepted: true, sequence: 1 } }));
    const result = await postMatchingSubmit(command, options(trade.url, matching.url));
    expect(result).toMatchObject({ ok: false, error: { code: 'matching_lifecycle_proof_unavailable' } });
    expect(matching.seen).toHaveLength(0);
  });

  it('an unreachable svc-trade, or one answering with no refusal code, refuses as no proof', async () => {
    const matching = await stand(() => ({ status: 200, json: { accepted: true, sequence: 1 } }));
    const down = await postMatchingSubmit(command, options('http://127.0.0.1:1', matching.url));
    expect(down).toMatchObject({ ok: false, error: { code: 'matching_lifecycle_proof_unavailable' } });
    const trade = await stand(() => ({ status: 500, json: { error: 'boom' } }));
    const broken = await postMatchingSubmit(command, options(trade.url, matching.url));
    expect(broken).toMatchObject({ ok: false, error: { code: 'matching_lifecycle_proof_unavailable' } });
    expect(matching.seen).toHaveLength(0);
  });
});
