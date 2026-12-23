// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { preparedAnswerSchema, submitAnswerSchema } from '@intafaced/contracts/trade-venue-door';
import { createApiClient } from '../../../shared/api';
import { TestVenueProvider } from './venue.testkit';

const OWNER = '0x1111111111111111111111111111111111111111';
const typedData = {
  domain: { name: 'Exchange', version: '1', chainId: 1337, verifyingContract: `0x${'0'.repeat(40)}` },
  types: { Agent: [{ name: 'source', type: 'string' }] },
  primaryType: 'Agent',
  message: { source: 'b' },
};
const accepted = { definite: true, accepted: true, venueRef: null, order: null, asOf: '2026-12-04T02:00:00.000Z' };
const LIMIT_WORDS =
  "today's loss on this account could not be read from TEST Venue just now, so your daily loss limit of 1000 USDC can't be checked; this opening order is refused. Closing (reduce-only) orders still go through";

const replies: Array<() => Response> = [];
const transport = createApiClient({
  fetch: async () => {
    const next = replies.shift();
    if (!next) throw new Error('TEST: no reply queued');
    return next();
  },
});
const venue = {
  prepare: vi.fn(async (input: { intent: { clientOrderKey: string }; signer: { role: string; address: string } }) => ({
    ok: true,
    data: {
      actionKey: input.intent.clientOrderKey,
      prepared: {
        venueId: 'hl',
        signer: input.signer,
        nonce: '7',
        venueClientOrderId: '0xcloid',
        typedData,
        digest: `0x${'cd'.repeat(32)}`,
      },
      reused: venue.prepare.mock.calls.length > 1,
      signed: false,
      lastOutcome: null,
    },
  })),
  submit: vi.fn((actionKey: string, signature: unknown) =>
    transport.rest('/venue/submit', submitAnswerSchema, { method: 'POST', body: { actionKey, signature } }),
  ),
};
const wallet = {
  status: 'connected' as const,
  address: OWNER,
  chainId: 421614,
  guard: null,
  wallets: [],
  sign: vi.fn(async () => ({ status: 'signed', signature: '0xownersig' })),
};

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { outcomeText, refusedText, useVenueActions } = await import('./VenueKit');
const { venueCopy } = await import('./venue-copy');
const t = venueCopy.t as Parameters<typeof outcomeText>[0];

let host: HTMLDivElement;
let root: Root;
let actions: ReturnType<typeof useVenueActions>;
function Probe() {
  actions = useVenueActions(OWNER, null);
  return null;
}

beforeEach(async () => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  replies.length = 0;
  venue.prepare.mockClear();
  venue.submit.mockClear();
  wallet.sign.mockClear();
  localStorage.clear();
  await act(async () =>
    root.render(
      <TestVenueProvider api={venue} wallet={wallet}>
        <Probe />
      </TestVenueProvider>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const order = (key: string) =>
  ({
    kind: 'place_order',
    symbol: 'BTC-PERP',
    side: 'buy',
    type: 'limit',
    amount: '0.001',
    price: '1000',
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: key,
    builderFee: null,
  }) as const;
const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status });

describe('a submit refused before anything was sent', () => {
  it("the daily loss limit's fills unreadable at submit: the person reads the limit's refusal and can press again", async () => {
    replies.push(
      json(503, { code: 'ExchangeNotAvailable', message: LIMIT_WORDS, intafacedCode: 'trade.daily_loss_unreadable', sent: false }),
    );
    const refused = await act(() => actions.run(order('order:limit')));
    expect(refused).toEqual({ kind: 'refused', code: 'trade.daily_loss_unreadable', message: LIMIT_WORDS, beforeWallet: false });

    replies.push(json(200, { actionKey: 'order:limit', outcome: accepted, readBack: null }));
    const again = await act(() => actions.run(order('order:limit')));
    expect(again).toMatchObject({ kind: 'outcome', outcome: { definite: true, accepted: true } });
    expect(venue.submit).toHaveBeenCalledTimes(2);
  });

  it('a 503 that does not say nothing was sent (a send with no answer) still reads Not known', async () => {
    replies.push(
      json(503, { code: 'ExchangeNotAvailable', message: 'TEST: no answer to the send', intafacedCode: 'trade.venue.venue_down' }),
    );
    const result = await act(() => actions.run(order('order:no-answer')));
    expect(result).toEqual({ kind: 'unknown', clientOrderId: '0xcloid', nonce: '7' });
  });
});

const page = (status: number) => () => new Response('<!doctype html><title>TEST another version starts</title>', { status });
const unreadPrepare = (reply: () => Response) => {
  replies.push(reply);
  venue.prepare.mockImplementationOnce((async (body: unknown) =>
    transport.rest('/venue/prepare', preparedAnswerSchema, { method: 'POST', body })) as never);
};

describe('an answer of our own that nobody could read (#16862)', () => {
  // Catches: "The venue refused it" over an order the venue was never asked about.
  it.each([
    ['a page instead of an answer', page(200)],
    ['a page that says not found', page(404)],
    ['a page that says away', page(502)],
    ['our gateway without our service', json(502, { error: 'TEST away', code: 'edge.upstream_unavailable' })],
    [
      'no connection',
      () => {
        throw new Error('TEST no connection');
      },
    ],
  ])(
    'before anything was signed (%s), it says that this press sent nothing, blames nobody, and the next press goes out',
    async (_, reply) => {
      unreadPrepare(reply);
      const answer = await act(() => actions.run(order('order:unread')));
      expect(answer).toMatchObject({ kind: 'refused', code: 'trade.venue_prepare_unread', beforeWallet: true });
      expect(outcomeText(t, answer)).toBe(
        'This press sent nothing: our own service gave no answer that could be read. Try again in a moment.',
      );
      expect([wallet.sign.mock.calls.length, venue.submit.mock.calls.length]).toEqual([0, 0]);

      venue.prepare.mockClear(); // The stand-in calls a second prepare "reused"; here nothing was kept of the first.
      replies.push(json(200, { actionKey: 'order:unread', outcome: accepted, readBack: null }));
      expect(await act(() => actions.run(order('order:unread')))).toMatchObject({ kind: 'outcome', outcome: { accepted: true } });
    },
  );

  // Catches: an order that may stand at the exchange, called refused because a second press couldn't be prepared.
  it.each(['run', 'resend'] as const)('while the same order is still without an answer, it stays not known (%s)', async (how) => {
    replies.push(page(502));
    const sent = await act(() => actions.run(order('order:lost')));
    expect(sent).toEqual({ kind: 'unknown', clientOrderId: '0xcloid', nonce: '7' });
    unreadPrepare(page(200));
    expect(await act(() => actions[how](order('order:lost')))).toEqual(sent);
    expect(venue.submit).toHaveBeenCalledTimes(1);
  });

  // Catches: a signed order whose answer was a page, called refused and offered as if it never left.
  it('after it was signed and sent, it is not known, whatever the page said', async () => {
    replies.push(page(404));
    expect(await act(() => actions.run(order('order:sent')))).toEqual({ kind: 'unknown', clientOrderId: '0xcloid', nonce: '7' });
  });

  it('a refusal that could be read keeps its own code and words', async () => {
    unreadPrepare(json(422, { code: 'InvalidOrder', message: 'TEST closed', intafacedCode: 'trade.venue.market_halted' }));
    const answer = await act(() => actions.run(order('order:refused')));
    expect(answer).toEqual({ kind: 'refused', code: 'trade.venue.market_halted', message: 'TEST closed', beforeWallet: true });
    expect(outcomeText(t, answer)).toBe('The venue refused it: TEST closed');
  });

  it.each([undefined, 'edge.upstream_unavailable', 'denied.kyc_required', 'trade.venue.venue_down'])(
    '"The venue refused it" never stands before what the venue did not say (%s)',
    (code) => expect(refusedText(t, code, 'TEST why')).toBe('TEST why'),
  );
});
