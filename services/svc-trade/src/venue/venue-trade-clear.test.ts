/**
 * A tester cleared by the trading checks alone (`trd`, no approved level) places an order through the venue's REST door,
 * and the desk's Open orders lists it from the venue with the person's own labels (`trade.venueOrderLabels.list`). These
 * records admit whom the REST door admits, and no one more.
 */
import { describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { venueOrderLabelsRouter } from './order-labels-router.js';
import { entryExitsRouter } from './entry-exits-router.js';
import { tradeJournalRouter } from './trade-journal-router.js';

const SECRET = 'a-venue-trade-clear-test-edge-secret';
const USER = '11111111-1111-4111-8111-111111111111';
const OWNER = '0x1111111111111111111111111111111111111111';
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-trade' });

function as(p: Partial<Principal>, region = 'SG') {
  const principal = {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['trade:read'],
    tier: 'none',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
    ...p,
  } as Principal;
  const raw = encodePrincipal(principal);
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, region),
      'x-intafaced-region': region,
    },
    id: 'req-venue-trade-clear',
  });
}

const labels = { labels: [{ venueClientOrderId: '0xabc', label: 'TEST' }], types: [] };
const door = { orderLabelsOf: async () => labels };
const exits = { list: async () => ({ exits: [] }) };

describe('the venue records admit the trading checks’ clear, as the REST door does', () => {
  it('lists the labels and exits of a person cleared for trading alone', async () => {
    const cleared = as({ tier: 'none', trd: true });
    // Each answer or refusal is read as a value, so a refusal fails the expect below, naming what it said.
    const outcome = (call: Promise<unknown>) =>
      call.then(
        (answer) => ({ answer }),
        (e: Error) => ({ refused: e.message }),
      );
    expect(await outcome(venueOrderLabelsRouter(door).createCaller(cleared).list({ owner: OWNER }))).toEqual({ answer: labels });
    expect(
      await outcome(
        entryExitsRouter(exits as never)
          .createCaller(cleared)
          .list({ owner: OWNER }),
      ),
    ).toEqual({ answer: { exits: [] } });
  });

  it('still refuses a person neither verified nor cleared, with the verification code', async () => {
    const plain = as({ tier: 'none' });
    await expect(venueOrderLabelsRouter(door).createCaller(plain).list({ owner: OWNER })).rejects.toMatchObject({
      code: 'FORBIDDEN',
      cause: { code: 'denied.kyc_required' },
    });
    await expect(
      entryExitsRouter(exits as never)
        .createCaller(plain)
        .list({ owner: OWNER }),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
      cause: { code: 'denied.kyc_required' },
    });
  });

  it('still refuses a cleared person where the trade rule asks more than basic', async () => {
    await expect(
      venueOrderLabelsRouter(door)
        .createCaller(as({ tier: 'none', trd: true }, 'GB'))
        .list({ owner: OWNER }),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('refuses a caller without trade:read before the check', async () => {
    await expect(
      venueOrderLabelsRouter(door)
        .createCaller(as({ tier: 'full', scopes: [] }))
        .list({ owner: OWNER }),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });
});

/**
 * #14304: the journal, and the desk's Closed trades panel that reads it, read the person's own venue account as the
 * labels do. With no journal wired the handler answers `trade.journal_unavailable`, so reaching it means the gate let
 * the person through; the gate's refusal is `denied.kyc_required`.
 */
describe('the trade journal admits the trading checks’ clear, as the REST door does', () => {
  const since = '2026-11-01T00:00:00.000Z';
  const reached = { code: 'SERVICE_UNAVAILABLE', cause: { code: 'trade.journal_unavailable' } };
  const refused = { code: 'FORBIDDEN', cause: { code: 'denied.kyc_required' } };

  it('reads the closed trades and a replay of a person cleared for trading alone', async () => {
    const journal = tradeJournalRouter(null).createCaller(as({ tier: 'none', trd: true }));
    await expect(journal.closedTrades({ owner: OWNER, since, limit: 50 })).rejects.toMatchObject(reached);
    await expect(journal.replay({ owner: OWNER, since, tradeId: 'fill-1' })).rejects.toMatchObject(reached);
  });

  it('still refuses a person neither verified nor cleared, with the verification code', async () => {
    const journal = tradeJournalRouter(null).createCaller(as({ tier: 'none' }));
    await expect(journal.closedTrades({ owner: OWNER, since, limit: 50 })).rejects.toMatchObject(refused);
    await expect(journal.replay({ owner: OWNER, since, tradeId: 'fill-1' })).rejects.toMatchObject(refused);
  });

  it('still refuses a cleared person where the trade rule asks more than basic', async () => {
    const journal = tradeJournalRouter(null).createCaller(as({ tier: 'none', trd: true }, 'GB'));
    await expect(journal.closedTrades({ owner: OWNER, since, limit: 50 })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
