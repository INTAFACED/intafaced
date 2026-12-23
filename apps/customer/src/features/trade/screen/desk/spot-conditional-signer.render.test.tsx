// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { privateKeyToAccount } from 'viem/accounts';
import { DeskSigningContext, heldKeys } from '../../venue/VenueKit';
import { TestVenueProvider } from '../../venue/venue.testkit';
import type { SessionSigning } from '../../venue/session-signer';
import { venueMarketSchema } from '../../venue-api';
import { VenueConditionalOrders } from './VenueConditionalOrders';

// External: On a venue whose trades only a session key signs (Hyperliquid: its orders name chain 1337, which a wallet refuses), a

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const createSpotOrder = vi.fn();
const submit = vi.fn();
const spotOrders = vi.fn();
const modifySpotOrder = vi.fn();
const cancelSpotOrder = vi.fn();
const reviewSpotOrder = vi.fn();
const walletSign = vi.fn();

const OWNER = '0x1111111111111111111111111111111111111111';
const KEY = `0x${'5b'.repeat(32)}` as const;
const session = privateKeyToAccount(KEY);
const AGENT = session.address.toLowerCase();
const live: NonNullable<SessionSigning['live']> = { privateKey: KEY, address: session.address, nextTicket: 0, pendingOrder: null };
const market = venueMarketSchema.parse({
  symbol: 'PURR-USDC',
  kind: 'spot',
  baseAsset: 'PURR',
  quoteAsset: 'USDC',
  orderTypes: ['limit', 'market'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: [],
  maxLeverageBps: null,
  tickSize: '0.1',
  lotSize: '0.001',
  minOrderNotional: '10',
  priceBandBps: '1000',
  maxOpenOrders: 3,
  maxOrderQty: '100',
  maxOrderNotional: '10000',
  makerFeeBps: { known: true, value: '1' },
  takerFeeBps: { known: true, value: '3.5' },
  listedBy: { known: false },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: false },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: false },
  mark: { known: false },
  funding: { known: false },
  triggerSources: ['last'],
});

const typedData = {
  domain: { name: 'Exchange', version: '1', chainId: 1337, verifyingContract: '0x0000000000000000000000000000000000000000' },
  types: {
    Agent: [
      { name: 'source', type: 'string' },
      { name: 'connectionId', type: 'bytes32' },
    ],
  },
  primaryType: 'Agent',
  message: { source: 'b', connectionId: `0x${'ab'.repeat(32)}` },
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  spotOrders.mockReset().mockResolvedValue({ ok: true, data: { orders: [] } });
  modifySpotOrder.mockReset().mockResolvedValue({ ok: true, data: {} });
  cancelSpotOrder.mockReset().mockResolvedValue({ ok: true, data: {} });
  reviewSpotOrder.mockReset().mockResolvedValue({ ok: true, data: { legs: [LEG] } });
  createSpotOrder.mockReset().mockImplementation(async (req: { signer?: { role: string; address: string } }) => ({
    ok: true,
    data: {
      restsOn: 'venue',
      reused: false,
      actionKey: 'spot-cond:k:venue',
      prepared: { digest: `0x${'cd'.repeat(32)}`, typedData, signer: req.signer, venueClientOrderId: '0x01', nonce: 1 },
    },
  }));
  submit.mockReset().mockResolvedValue({ ok: true, data: { outcome: { definite: true, accepted: true, order: { status: 'open' } } } });
  walletSign.mockReset();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

function render(signing: SessionSigning | null) {
  act(() =>
    root.render(
      <TestVenueProvider
        api={{ submit, createSpotOrder, reviewSpotOrder, spotOrders, modifySpotOrder, cancelSpotOrder }}
        wallet={{ sign: walletSign }}
      >
        <DeskSigningContext.Provider value={signing}>
          <VenueConditionalOrders market={market} owner={OWNER} venueName="TEST venue" />
        </DeskSigningContext.Provider>
      </TestVenueProvider>,
    ),
  );
}

function type(label: string, value: string) {
  const input = host.querySelector<HTMLInputElement>(`input[aria-label^="${label}"]`)!;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const LEG = {
  role: 'stop',
  side: 'sell',
  liquidity: 'taker',
  price: '94',
  quantity: '1',
  venueFeeBps: '3.5',
  builderFeeBps: '0',
  estimatedFee: '0.03',
  feeAsset: 'USDC',
};
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
async function press(name: string) {
  const found = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
  if (!found) throw new Error(`no "${name}" button`);
  await act(async () => found.click());
  await pass(10);
}
async function confirm(name: string) {
  await pass(700);
  await press(name);
}
function fillStopLimit() {
  type('Size', '1');
  type('Trigger price', '95');
  type('Limit price', '94');
}
async function placeStopLimit() {
  fillStopLimit();
  await press('Review');
  if (host.querySelector('[data-testid="spot-conditional-place"]')) await confirm('Place order');
}

describe('a spot stop the venue holds, on a session-key venue', () => {
  it('is prepared for the live session key, which signs it with no wallet prompt', async () => {
    render({ tradesSignedBy: 'session_key', live });
    await placeStopLimit();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(createSpotOrder).toHaveBeenCalledTimes(1);
    expect(createSpotOrder.mock.calls[0]![0]).toMatchObject({ kind: 'stop_limit', signer: { role: 'agent', address: AGENT } });
    expect(walletSign).not.toHaveBeenCalled();
    const [key, signature] = submit.mock.calls[0]!;
    expect(key).toBe('spot-cond:k:venue');
    expect(signature.signedBy.toLowerCase()).toBe(AGENT);
    expect(signature.signature).toBe(await session.signTypedData(typedData as never));
    expect(host.textContent).toContain('Rests on the venue as its trigger order.');
    expect(heldKeys(OWNER).get('0x01')).toBe('spot-cond:k:venue');
  });

  it('with no session on such a venue, is refused naming the session, and nothing is prepared', async () => {
    render({ tradesSignedBy: 'session_key', live: null });
    await placeStopLimit();
    expect(host.querySelector('[data-testid="spot-conditional-refusal"]')?.textContent).toContain('trade.venue_session_needed');
    expect(createSpotOrder).not.toHaveBeenCalled();
  });

  it("where the wallet signs trades, the owner's wallet signs it as before", async () => {
    walletSign.mockResolvedValue({ status: 'signed', signature: '0xsig' });
    render({ tradesSignedBy: 'owner_wallet', live: null });
    await placeStopLimit();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(createSpotOrder.mock.calls[0]![0]).toMatchObject({ signer: { role: 'owner', address: OWNER } });
    expect(walletSign).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0]![1]).toEqual({ digest: `0x${'cd'.repeat(32)}`, signature: '0xsig', signedBy: OWNER });
  });
});

describe('a spot conditional order is placed, changed and cancelled only after its one review', () => {
  const ARMED = {
    id: 'TEST-1',
    clientOrderId: 'sc-TEST',
    kind: 'stop_limit',
    symbol: 'PURR-USDC',
    side: 'sell',
    quantity: '5',
    status: 'armed',
    restsOn: 'engine',
    label: 'TEST engine',
    triggerPrice: '95',
    limitPrice: '94',
    referencePrice: '100',
    legs: [{ role: 'stop', side: 'sell', type: 'limit', price: '94', triggerPrice: '95', quantity: '5', status: 'armed', filled: null }],
  };
  const holds = (...orders: object[]) => spotOrders.mockResolvedValue({ ok: true, data: { orders } });
  const shown = (testId: string) => host.querySelector(`[data-testid="${testId}"]`)?.textContent ?? null;
  const wallet = { tradesSignedBy: 'owner_wallet', live: null } as const;
  const show = async () => {
    walletSign.mockResolvedValue({ status: 'signed', signature: '0xsig' });
    render(wallet);
    await pass(10);
  };

  // Catches: "Place order" sending the order on its one press, before its trigger, limit and fees were shown.
  it('Review shows the order and its fees and sends nothing; a second press on Place order cannot send it twice', async () => {
    await show();
    fillStopLimit();
    await press('Review');
    expect(shown('spot-conditional-place')).toContain('Sell 1 PURR');
    expect(shown('spot-conditional-place')).toContain('95 USDC');
    expect(shown('spot-conditional-review')).toContain('taker fee 3.5 bps');
    expect(createSpotOrder).not.toHaveBeenCalled();
    await pass(700);
    const place = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Place order')!;
    await act(async () => {
      place.click();
      place.click();
    });
    await pass(10);
    expect(createSpotOrder).toHaveBeenCalledTimes(1);
  });

  // Catches: a lost answer worded as a refusal, and a repeat sent under a new id, which could place it twice.
  it('no answer is said to be unknown, and asking again uses the same id', async () => {
    createSpotOrder.mockResolvedValue({ ok: false, reason: 'uncertain', message: 'TEST no answer' });
    await show();
    await placeStopLimit();
    expect(shown('spot-conditional-refusal')).toContain('No answer came back, so your order may be placed');
    await placeStopLimit();
    const ids = createSpotOrder.mock.calls.map(([asked]) => (asked as { clientOrderId: string }).clientOrderId);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(1);
  });

  // Catches: a stop whose first answer was lost, sent again at a new trigger and called the same order while the old trigger stays armed; the types allow it.
  it('a changed trigger after a lost answer says the earlier order holds the old one', async () => {
    createSpotOrder.mockResolvedValueOnce({ ok: false, reason: 'uncertain', message: 'TEST no answer' });
    await show();
    await placeStopLimit();
    createSpotOrder.mockResolvedValueOnce({ ok: true, data: { restsOn: 'engine', conditional: ARMED, reused: true, entry: null } });
    type('Trigger price', '96');
    await press('Review');
    await confirm('Place order');
    expect(shown('spot-conditional-refusal')).toContain('with its price at 95 USDC. This change wasn’t sent.');
    expect(shown('spot-conditional-outcome')).toBeNull();
  });

  // Catches: "Save" and "Cancel" on a waiting order sent on one press.
  it('Save and Cancel on a waiting order each open a review and send only what it showed', async () => {
    holds(ARMED);
    await show();
    await press('Modify');
    type('New trigger', '96');
    await press('Save');
    expect(shown('spot-conditional-modify')).toContain('96 USDC');
    expect(modifySpotOrder).not.toHaveBeenCalled();
    await confirm('Confirm change');
    expect(modifySpotOrder).toHaveBeenCalledExactlyOnceWith('TEST-1', { triggerPrice: '96', limitPrice: '94' });

    await press('Cancel');
    expect(shown('spot-conditional-cancel')).toContain('Sell 5 PURR');
    expect(cancelSpotOrder).not.toHaveBeenCalled();
    await confirm('Confirm cancel');
    expect(cancelSpotOrder).toHaveBeenCalledExactlyOnceWith('TEST-1');
  });

  // Catches: a cancel confirmed for a waiting order that has fired since and is now a live one.
  it('an order that fired since the review is shown again before it is cancelled', async () => {
    holds(ARMED);
    await show();
    await press('Cancel');
    holds({ ...ARMED, status: 'fired' });
    await confirm('Confirm cancel');
    expect(cancelSpotOrder).not.toHaveBeenCalled();
    expect(shown('send-review-changed')).not.toBeNull();
  });
});
