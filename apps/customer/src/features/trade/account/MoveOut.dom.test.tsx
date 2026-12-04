// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HyperliquidTestnetUserVenue } from '@intafaced/venue-hyperliquid';
import { withdrawalChainOf } from '@intafaced/venue-contracts';

// INTAFACED/intafaced#13178: the move out forwards what arrived from the wallet on the pay-in's chain, so a venue that pays
// a withdrawal on another chain (Hyperliquid's bridge, on its own chain) is refused at review, before the second factor,
// with the figure and nothing signed. The venue's payout chain is the one the real adapter declares, read the way the
// door reads it; a venue paying on the pay-in's chain still reaches the second factor.

const OWNER = '0x1111111111111111111111111111111111111111';
const APP_CHAIN = 84532;
// TEST: the partner's pay-in as svc-bank's pay-yourself summary names it, on the app's chain.
const payYourself = {
  payIn: {
    label: 'TEST' as const,
    chainId: APP_CHAIN,
    token: `0x${'a'.repeat(40)}`,
    tokenDecimals: 6,
    address: `0x${'b'.repeat(40)}`,
    asset: 'USDC',
    confirmations: 1,
  },
  partnerFee: null,
  realised: { unread: 'TEST' },
  moves: [],
  credits: [],
  rule: null,
};
const summary = {
  asset: 'USDC',
  equity: '50',
  free: '50',
  usedMargin: '0',
  maintenanceMargin: '0',
  marginRatio: { known: false as const },
  collateral: { known: false as const },
  withdrawable: '50',
};

const run = vi.fn();
const sign = vi.fn();
const stepUp = vi.fn();
vi.mock('../../session', async (actual) => ({
  ...(await actual<typeof import('../../session')>()),
  useSession: () => ({ api: { call: vi.fn() }, userId: 'TEST-user' }),
}));
vi.mock('../../protocol', async (actual) => ({
  ...(await actual<typeof import('../../protocol')>()),
  useWallet: () => ({ sign }),
  usePolled: () => ({ data: payYourself, failure: null, reload: () => undefined }),
}));
vi.mock('../venue/VenueKit', () => ({ useVenueActions: () => ({ run }) }));
vi.mock('../../money', () => ({
  StepUpConfirm: () => {
    stepUp();
    return <div data-testid="step-up" />;
  },
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { MoveOut } = await import('./MoveOut');

/** The Hyperliquid TEST venue as the door names it: the real adapter's descriptor; it reads nothing to be built. */
const hyperliquid = new HyperliquidTestnetUserVenue({
  appEnv: 'test',
  fetch: async () => {
    throw new Error('TEST: the descriptor reads nothing');
  },
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  run.mockClear();
  sign.mockClear();
  stepUp.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function review(venue: { id: string | undefined; name: string; withdrawalChainId: number | null }, amount: string) {
  act(() =>
    root.render(<MoveOut owner={OWNER} venue={venue} summary={summary as never} partner="TEST partner" onMoved={() => undefined} />),
  );
  const input = host.querySelector('input[name="move-out-amount"]') as HTMLInputElement;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, amount);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const button = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Review move out')!;
  act(() => button.click());
}

describe('MoveOut: the venue’s payout chain (#13178)', () => {
  it('refuses a move out of Hyperliquid, whose bridge pays on another chain, before the second factor, nothing signed', () => {
    const payout = withdrawalChainOf(hyperliquid.venue);
    expect(payout).toBe(421_614);
    review({ id: hyperliquid.venue.id, name: 'TEST venue (testnet)', withdrawalChainId: payout }, '25');
    expect(host.querySelector('[data-refusal-body]')!.textContent).toBe(
      'TEST venue (testnet) pays a withdrawal of 25 USDC on network 421614, and TEST partner receives on network 84532, so it would wait in your wallet and never reach your partner account. Nothing was sent.',
    );
    expect(host.querySelector('[data-testid="move-out-refusal"] code')!.textContent).toBe('trade.move_out_payout_chain');
    expect(host.querySelector('[data-testid="move-out-review"]')).toBeNull();
    expect(stepUp).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    expect(sign).not.toHaveBeenCalled();
  });

  it('refuses a venue that names no chain it pays on, nothing signed', () => {
    review({ id: 'test-venue', name: 'TEST venue simulator', withdrawalChainId: null }, '25');
    expect(host.querySelector('[data-refusal-body]')!.textContent).toBe(
      'TEST venue simulator doesn’t say which network it pays a withdrawal on, so the room can’t send it on to your partner account. Nothing was sent.',
    );
    expect(stepUp).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    expect(sign).not.toHaveBeenCalled();
  });

  it('reaches the second factor when the venue pays on the pay-in’s chain', () => {
    review({ id: 'test-venue', name: 'TEST venue simulator', withdrawalChainId: APP_CHAIN }, '25');
    expect(host.querySelector('[data-testid="move-out-refusal"]')).toBeNull();
    expect(host.querySelector('[data-testid="move-out-review"]')).not.toBeNull();
    expect(stepUp).toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    expect(sign).not.toHaveBeenCalled();
  });
});
