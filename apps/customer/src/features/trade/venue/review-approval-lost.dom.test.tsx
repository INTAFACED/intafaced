// @vitest-environment happy-dom
// A new trader's first order needs our builder fee approved. When the venue's answer to that signed approval is lost,
// pressing Approve again sends the same signed approval (the same bytes, no new wallet prompt), and once the venue's
// approval record shows it the order is placed from the same review, never closed and reopened (INTAFACED/intafaced#13526).
// The review runs on the desk's real `useVenueActions`; only the door behind it is a stand-in that keeps one stored action
// per key, as svc-trade's user-venue-door.ts does.
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderIntent, VenuePreview, VenueUp } from '../venue-api';
import type { ActionResult, VenueAccount } from './VenueKit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ASOF = '2026-12-05T02:00:00.000Z';
const OWNER = '0x1111111111111111111111111111111111111111';
const BUILDER = '0x2222222222222222222222222222222222222222';
const typedData = {
  domain: { name: 'Exchange', version: '1', chainId: 1337, verifyingContract: `0x${'0'.repeat(40)}` },
  types: { Agent: [{ name: 'source', type: 'string' }] },
  primaryType: 'Agent',
  message: { source: 'b' },
};

const STATUS: VenueUp = {
  enabled: true,
  available: true,
  venue: { id: 'hyperliquid', displayName: 'TEST Venue', proofLevel: 'simulator' },
  chainId: 84532,
  builder: { address: BUILDER, feeBps: '1' },
  test: true,
  routes: false,
};
const PREVIEW: VenuePreview = {
  symbol: 'ETH-PERP',
  kind: 'perpetual',
  lock: { asset: 'USDC', amount: '9' },
  role: 'taker',
  venueFee: { known: true, value: { asset: 'USDC', amount: '0.009' } },
  builderFee: { known: true, value: { asset: 'USDC', amount: '0.009' } },
  perpetual: { leverageBps: 100_000, marginMode: 'cross', initialMargin: { known: true, value: '9' }, liquidationPrice: { known: false } },
};
const ORDER: OrderIntent = {
  kind: 'place_order',
  symbol: 'ETH-PERP',
  side: 'buy',
  type: 'market',
  amount: '0.05',
  price: '3000',
  timeInForce: 'IOC',
  reduceOnly: false,
  clientOrderKey: 'review-approval-lost-1',
  builderFee: null,
};
const accepted = { definite: true, accepted: true, venueRef: null, order: null, asOf: ASOF } as const;

// The door: one stored action per key, its first signature kept, and the venue's answers queued per send.
type Stored = { signer: unknown; nonce: string; signature: string | null; lastOutcome: unknown };
const stored = new Map<string, Stored>();
const answers: unknown[] = [];
// The venue's own record of the builder approval: none until an approval send reaches it.
let venueApproval = '0';
const venue = {
  prepare: vi.fn(async (input: { intent: { kind: string; clientOrderKey?: string }; actionKey?: string; signer: unknown }) => {
    const key = input.intent.kind === 'place_order' ? input.intent.clientOrderKey! : input.actionKey!;
    const row = stored.get(key) ?? { signer: input.signer, nonce: String(stored.size + 1), signature: null, lastOutcome: null };
    const reused = stored.has(key);
    stored.set(key, row);
    return {
      ok: true,
      data: {
        actionKey: key,
        prepared: {
          venueId: 'hyperliquid',
          signer: row.signer,
          nonce: row.nonce,
          venueClientOrderId: input.intent.kind === 'place_order' ? '0xcloid' : null,
          typedData,
          digest: `0x${row.nonce.padStart(64, '0')}`,
        },
        reused,
        signed: row.signature !== null,
        lastOutcome: row.lastOutcome,
      },
    };
  }),
  submit: vi.fn(async (actionKey: string, signature: { signature: string }) => {
    const row = stored.get(actionKey)!;
    row.signature ??= signature.signature;
    const outcome = answers.shift();
    if (!outcome) throw new Error('TEST: no venue answer queued');
    row.lastOutcome = outcome;
    // An approval the venue accepted is on its record from then on.
    if (actionKey !== ORDER.clientOrderKey && (outcome as { definite: boolean }).definite) venueApproval = '1';
    return { ok: true, data: { actionKey, outcome, readBack: null } };
  }),
};
const wallet = { sign: vi.fn(async () => ({ status: 'signed', signature: `0xsig${wallet.sign.mock.calls.length}` })) };
vi.mock('./venue-words', async (actual) => ({ ...(await actual<typeof import('./venue-words')>()), useVenueApi: () => venue }));
const connect = async () => ({ ok: true });
vi.mock('../../protocol', async (actual) => ({
  ...(await actual<typeof import('../../protocol')>()),
  useWallet: () => wallet,
  useConnectWallet: () => connect,
}));

const { useVenueActions } = await import('./VenueKit');
const { ReviewDialog } = await import('./VenueReview');

/** One order review on the desk: its approval read is the venue's record, read again on reload. */
function Desk() {
  const { run } = useVenueActions(OWNER, null);
  const [approval, setApproval] = useState(venueApproval);
  const [result, setResult] = useState<ActionResult | null>(null);
  const polled = { data: null, failure: null, reload: () => undefined } as const;
  const account: VenueAccount = {
    balances: polled,
    openOrders: polled,
    fills: polled,
    positions: polled,
    approval: { data: { asOf: ASOF, venueId: 'hyperliquid', value: approval }, failure: null, reload: () => setApproval(venueApproval) },
    reload: () => setApproval(venueApproval),
  };
  return (
    <ReviewDialog
      title="Review your long"
      preview={{ asOf: ASOF, venueId: 'hyperliquid', value: PREVIEW }}
      intent={ORDER}
      status={STATUS}
      account={account}
      owner={OWNER}
      run={run}
      confirmLabel="Open long"
      result={result}
      onConfirm={() => void run(ORDER).then(setResult)}
      onClose={() => undefined}
    />
  );
}

let host: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  stored.clear();
  answers.length = 0;
  venueApproval = '0';
  venue.prepare.mockClear();
  venue.submit.mockClear();
  wallet.sign.mockClear();
  await act(async () => root.render(<Desk />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const button = (name: string) => [...host.ownerDocument.querySelectorAll('button')].find((b) => b.textContent === name);
const outcomes = () => [...host.ownerDocument.querySelectorAll('[data-testid="venue-outcome"]')].map((n) => n.textContent ?? '');
const press = async (name: string) => {
  const b = button(name);
  if (!b) throw new Error(`TEST: no ${name} button`);
  await act(async () => b.click());
};

describe('the order review after a lost answer to the builder fee approval (#13526)', () => {
  it('Approve sends the same signed approval again, and the order is placed without closing the review', async () => {
    // The first approval is signed and sent; the venue's answer to it is lost.
    answers.push({ definite: false, reason: 'timeout' });
    await press('Approve our builder fee in your wallet');
    expect(wallet.sign).toHaveBeenCalledTimes(1);
    expect(venue.submit).toHaveBeenCalledTimes(1);
    expect(outcomes()).toEqual([
      'Not known: the venue gave no definite answer to the builder fee approval. Its approval record is read again until it shows; press Approve to send the same signed approval again, with nothing new to sign. Your order is not sent.',
    ]);
    expect(venue.submit.mock.calls.map(([key]) => key)).not.toContain(ORDER.clientOrderKey);

    // Approve again: the same key and the same signed bytes go to the venue, with no new wallet prompt.
    answers.push(accepted);
    await press('Approve our builder fee in your wallet');
    expect(wallet.sign).toHaveBeenCalledTimes(1);
    expect(venue.submit).toHaveBeenCalledTimes(2);
    const [first, second] = venue.submit.mock.calls;
    expect(second![0]).toBe(first![0]);
    expect(second![1]).toEqual(first![1]);
    expect(outcomes()[0]).toBe('Our builder fee is approved. Your order is not sent: press Open long to send it.');

    // The venue's record now shows the approval: Open long sends the order from this same review.
    answers.push(accepted);
    await press('Open long');
    expect(wallet.sign).toHaveBeenCalledTimes(2);
    expect(venue.submit).toHaveBeenCalledTimes(3);
    expect(venue.submit.mock.calls[2]![0]).toBe(ORDER.clientOrderKey);
  });

  it('with the venue still giving no answer, Approve sends the same bytes again and asks the wallet for nothing', async () => {
    answers.push({ definite: false, reason: 'timeout' }, { definite: false, reason: 'already_submitted' });
    await press('Approve our builder fee in your wallet');
    await press('Approve our builder fee in your wallet');
    expect(wallet.sign).toHaveBeenCalledTimes(1);
    expect(venue.submit).toHaveBeenCalledTimes(2);
    expect(venue.submit.mock.calls[1]![1]).toEqual(venue.submit.mock.calls[0]![1]);

    // Open long, with the approval still not on the venue's record, asks for the approval first: the same bytes once
    // more, and no order is sent while the venue gives no answer.
    answers.push({ definite: false, reason: 'already_submitted' });
    await press('Open long');
    expect(wallet.sign).toHaveBeenCalledTimes(1);
    expect(venue.submit).toHaveBeenCalledTimes(3);
    expect(venue.submit.mock.calls[2]![1]).toEqual(venue.submit.mock.calls[0]![1]);
    expect(venue.submit.mock.calls.map(([key]) => key)).not.toContain(ORDER.clientOrderKey);
  });
});
