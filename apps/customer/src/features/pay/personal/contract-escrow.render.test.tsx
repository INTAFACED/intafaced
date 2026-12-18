// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProtocolEscrowDeal } from '@intafaced/contracts/protocol-escrow';
import { TestWalletProvider } from '../../protocol';
import { TestSessionProvider } from '../../session';
import type { PersonalPayApi } from '../pay-api';
import type { Trade } from '../schemas';
import { ContractEscrowPanel } from './ContractEscrow';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const SELLER = '11111111-1111-4111-8111-111111111111';
const BUYER = '22222222-2222-4222-8222-222222222222';
const ESCROW = `0x${'e5'.repeat(20)}`;
const JUDGE = `0x${'d4'.repeat(20)}`;
const SELLER_WALLET = `0x${'b3'.repeat(20)}`;
const BUYER_WALLET = `0x${'b2'.repeat(20)}`;
const YEAR_2100 = 4_102_444_800;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const trade = (over: Partial<Trade> = {}, escrow: string | null = ESCROW): Trade =>
  ({
    id: '0b6f1c1e-4a7d-4c55-9d1e-2f6f0e8a1b2c',
    sellerId: SELLER,
    buyerId: BUYER,
    asset: 'USDT',
    amount: '10',
    status: 'escrowed',
    resolution: null,
    escrowedAt: null,
    escrowKind: 'contract',
    contract: {
      chainId: 84532,
      token: `0x${'a1'.repeat(20)}`,
      units: '10000000',
      buyerWallet: BUYER_WALLET,
      paymentWindowSeconds: 900,
      escrow,
      judge: JUDGE,
      dealId: '7',
      sellerWallet: SELLER_WALLET,
    },
    ...over,
  }) as Trade;

async function panel(order: Trade, userId: string, deal: Partial<ProtocolEscrowDeal>, server: 'created' | 'cancelled' = 'cancelled') {
  const reload = vi.fn();
  const sendSequence = vi.fn(async () => ({ status: 'rejected' }));
  const syncContractDeal = vi.fn(async () => ({ ok: true as const, data: trade({ status: 'cancelled' }) }));
  const closed = { ok: true, data: trade({ status: server }) } as Awaited<ReturnType<PersonalPayApi['trade']>>;
  const pay: Partial<PersonalPayApi> = {
    contractEscrow: async () => ({ ok: false, reason: 'error', code: 'p2p.contract_escrow_off', message: 'not offered' }),
    syncContractDeal,
    trade: async () => closed,
  };
  const read = { escrow: ESCROW, held: '10000000', state: 'locked', chainTime: 1, paymentDeadline: YEAR_2100, ...deal };
  const address = userId === SELLER ? SELLER_WALLET : BUYER_WALLET;
  await act(async () => {
    root.render(
      <TestSessionProvider
        value={{ userId, session: null, api: { call: async () => ({ ok: true, data: { ...read, to: ESCROW, data: '0x' } }) } }}
      >
        <TestWalletProvider value={{ status: 'connected', address, chainId: 84532, guard: { ok: true }, sendSequence }}>
          <ContractEscrowPanel
            pay={pay as PersonalPayApi}
            trade={order}
            userId={userId}
            reload={reload}
            markPaid={{
              title: 'Mark payment sent',
              description: '',
              review: null,
              ready: true,
              notReadyReason: '',
              onOpen: () => undefined,
            }}
          />
        </TestWalletProvider>
      </TestSessionProvider>,
    );
  });
  return {
    reload,
    sendSequence,
    syncContractDeal,
    part: (id: string) => host.querySelector(`[data-testid="${id}"]`),
    buttons: () => [...host.querySelectorAll('button')].map((button) => button.textContent?.trim()),
  };
}

const REFUND = 'Refund to me from the contract';
const EARLY = 'Release now, before the buyer marks it paid';

describe('the contract escrow on the order page (J-p2p-21)', () => {
  // Catches: a buyer sent to pay for coins the seller already took back from the contract with another tool.
  it('tells the buyer not to pay once the seller was refunded, and brings the order up to the deal', async () => {
    const shown = await panel(trade(), BUYER, { state: 'refunded', held: '0' });
    expect(shown.part('order-contract-do-not-pay')?.textContent).toContain('Do not send money');
    expect(shown.buttons()).not.toContain('Mark payment sent');
    expect(shown.syncContractDeal).toHaveBeenCalledTimes(1);
    expect(shown.reload).toHaveBeenCalledTimes(1);
  });

  // Catches: an order that already matches its deal synced, and reloaded, again and again.
  it('leaves an order that already matches its deal alone', async () => {
    const shown = await panel(trade(), BUYER, {});
    expect(shown.buttons()).toContain('Mark payment sent');
    expect(shown.part('order-contract-do-not-pay')).toBeNull();
    expect(shown.syncContractDeal).not.toHaveBeenCalled();
  });

  // Catches: a deal with the same number on another contract shown, or moved, as this order's.
  it('neither shows nor moves a deal on a contract the order does not name', async () => {
    for (const escrow of [null, SELLER_WALLET]) {
      const shown = await panel(trade({}, escrow), BUYER, { state: 'released' });
      expect(shown.part('order-contract-elsewhere')?.textContent).toContain(escrow ?? 'an earlier escrow contract');
      expect(shown.part('order-contract-do-not-pay')).not.toBeNull();
      expect(shown.part('order-deal-state')).toBeNull();
      expect(shown.buttons()).toEqual([]);
      expect(shown.syncContractDeal).not.toHaveBeenCalled();
    }
  });

  // Catches: no way in the app to pay a buyer whose wallet cannot mark the payment, or a refund offered inside their window.
  it('lets the seller release before the buyer marks it paid, and refund only after the window', async () => {
    const early = await panel(trade(), SELLER, {});
    expect(early.buttons()).toContain(EARLY);
    expect(early.buttons()).not.toContain(REFUND);
  });

  // Catches: the window judged by the last block alone, so a quiet chain still tells the buyer to pay after it.
  it('offers the refund once the payment window has passed on the clock, though no new block says so', async () => {
    const shown = await panel(trade(), SELLER, { chainTime: 1, paymentDeadline: 2 });
    expect(shown.buttons()).toContain(REFUND);
  });

  // Catches: coins of a running deal stuck in the app because the contract escrow is no longer offered for new orders.
  it('still moves a running deal when new orders are no longer offered the contract escrow', async () => {
    const shown = await panel(trade({ status: 'fiat_sent' }), SELLER, { state: 'paid' });
    const release = [...host.querySelectorAll('button')].find((button) => button.textContent?.includes('Release from the contract'));
    await act(async () => release?.click());
    expect(shown.sendSequence).toHaveBeenCalledTimes(1);
  });

  // Catches: coins locked under a judge the order does not name, which the order would refuse (project-state#4984).
  it('names the support judge before the coins are locked, and opens no deal that names another', async () => {
    const waiting = trade({ status: 'created' });
    const order = { ...waiting, contract: { ...waiting.contract!, dealId: null, sellerWallet: null } };
    const shown = await panel(order, SELLER, {}, 'created');
    expect(shown.part('escrow-judge')?.textContent).toBe(JUDGE);
    expect(shown.part('order-contract-fund-rules')?.textContent).toContain('two support judges must sign');
    const fund = [...host.querySelectorAll('button')].find((button) => button.textContent?.includes('Open and fund'));
    await act(async () => fund?.click());
    expect(shown.sendSequence).not.toHaveBeenCalled();
    expect(host.textContent).toContain('another escrow contract or support judge');
  });

  // Catches: coins locked for an order that closed while the page still showed it waiting for them.
  it('asks for no coins once the order has closed on the server', async () => {
    const waiting = trade({ status: 'created' });
    const shown = await panel({ ...waiting, contract: { ...waiting.contract!, dealId: null, sellerWallet: null } }, SELLER, {});
    const fund = [...host.querySelectorAll('button')].find((button) => button.textContent?.includes('Open and fund'));
    expect(fund).toBeDefined();
    await act(async () => fund?.click());
    expect(shown.sendSequence).not.toHaveBeenCalled();
    expect(shown.reload).toHaveBeenCalledTimes(1);
  });
});
