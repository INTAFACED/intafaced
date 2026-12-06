// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { submitAnswerSchema } from '@intafaced/contracts/trade-venue-door';
import { createApiClient } from '../../../shared/api';

// A submit the door refused before anything reached the venue (svc-trade user-venue-door.ts `send`, while the
// action has no stored signature) says so with `sent: false`, even on a 503 such as a blocking daily loss limit whose
// fills could not be read. The desk then reads the refusal in its own words and can press again; a 503 that says no such
// thing (a send the venue gave no answer to) still reads "Not known". The submit goes through the app's real transport.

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
const wallet = { sign: vi.fn(async () => ({ status: 'signed', signature: '0xownersig' })) };
vi.mock('./venue-words', async (actual) => ({ ...(await actual<typeof import('./venue-words')>()), useVenueApi: () => venue }));
const connect = async () => ({ ok: true });
vi.mock('../../protocol', async (actual) => ({
  ...(await actual<typeof import('../../protocol')>()),
  useWallet: () => wallet,
  useConnectWallet: () => connect,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { useVenueActions } = await import('./VenueKit');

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
  await act(async () => root.render(<Probe />));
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

    // Pressed again once the fills read: the order is prepared, signed and sent, and the venue's answer is the outcome.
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
