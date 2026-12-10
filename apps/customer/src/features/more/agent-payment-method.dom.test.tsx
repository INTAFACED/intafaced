// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import type { OwnAgent } from '@intafaced/contracts/agents-own';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The service's answers by procedure, and what the page sent. */
let answers: Record<string, unknown>;
const sent: Array<{ procedure: string; input: unknown }> = [];

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('../session/session', () => {
  const answer = async (_service: string, procedure: string, input: unknown) => {
    sent.push({ procedure, input });
    return answers[procedure];
  };
  const api = {
    query: answer,
    mutate: answer,
    call(
      this: { query: (...args: never[]) => unknown; mutate: (...args: never[]) => unknown },
      record: { kind: string; module: string; path: string; output: unknown },
      input?: unknown,
      opts?: unknown,
    ) {
      return Reflect.apply(record.kind === 'query' ? this.query : this.mutate, this, [
        record.module,
        record.path,
        input,
        record.output,
        opts,
      ]);
    },
  };
  return { useApi: () => api, useSession: () => ({ userId: 'u-test' }) };
});

const { PaymentMethod, Refusal } = await import('./AgentBuilder');

const WALLET = '0x00000000000000000000000000000000000a11ce';
const AGENT = { id: '11111111-1111-4111-8111-111111111111' } as OwnAgent;

async function mount(node: React.ReactNode) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  return host;
}

describe('the Refusal of a run paid from a wallet (J-agents-02 #4)', () => {
  const figure = {
    worstCase: '0.010245',
    asset: 'USDT',
    method: 'wallet',
    address: WALLET,
    available: '0',
    token: 'TESTUSD',
    source: 'chain',
    chainId: 84532,
    block: '1234',
    asOf: '2026-11-09T00:00:00.000Z',
  };

  it('names the wallet, its figure in the chain’s own token name, the TEST chain and block, and the as-of time', async () => {
    const host = await mount(<Refusal code="agents.funds_insufficient" params={figure} />);
    const alert = host.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain('Wallet 0x0000…11ce holds 0 TESTUSD, as TEST chain 84532, block 1234 reported it at');
    expect(alert.textContent).toContain('worst case of 0.010245 USDT');
    expect(alert.textContent).toContain(new Date(figure.asOf).toLocaleString());
    expect(alert.textContent).toContain('worst case of 0.010245 USDT');
    expect(alert.getAttribute('title')).toBe(WALLET);
    expect(alert.getAttribute('data-block')).toBe('1234');
    expect(alert.getAttribute('data-as-of')).toBe(figure.asOf);
    expect(alert.querySelector('code')?.textContent).toBe('agents.funds_insufficient');
  });

  it('says the wallet’s amount could not be read, and why', async () => {
    const host = await mount(
      <Refusal
        code="agents.funds_unread"
        params={{ worstCase: '1', asset: 'USDT', method: 'wallet', address: WALLET, reason: 'chain_unreachable' }}
      />,
    );
    const alert = host.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain(
      'The amount in wallet 0x0000…11ce could not be read, so this run did not start: the chain could not be reached just now. Nothing was charged.',
    );
    expect(alert.getAttribute('data-reason')).toBe('chain_unreachable');
  });

  // Catches: a partner-paid funds refusal worded as a bare balance with no method, figure or time; the params are a loose record, so no type requires them in the words.
  it('paid by a partner, names the partner’s method, its reported figure and as-of time (#14874)', async () => {
    const asOf = '2026-12-10T09:00:00.000Z';
    const host = await mount(
      <Refusal
        code="agents.funds_insufficient"
        params={{
          worstCase: '0.012',
          asset: 'USDT',
          method: 'partner',
          label: 'TEST partner bank',
          available: '0.005',
          source: 'partner',
          asOf,
        }}
      />,
    );
    const alert = host.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain(
      'Your payment method at TEST partner bank has 0.005 USDT available, as TEST partner bank reported it at',
    );
    expect(alert.textContent).toContain(new Date(asOf).toLocaleString());
    expect(alert.textContent).toContain('worst case of 0.012 USDT');
    expect(alert.getAttribute('data-as-of')).toBe(asOf);
    expect(alert.querySelector('code')?.textContent).toBe('agents.funds_insufficient');
  });

  it('without a wallet keeps today’s words', async () => {
    const host = await mount(<Refusal code="agents.funds_insufficient" params={{ worstCase: '1', asset: 'USDT' }} />);
    expect(host.textContent).toContain('Your available balance is below this run’s worst case, so it did not start.');
    expect(host.querySelector('[role="alert"]')?.hasAttribute('title')).toBe(false);
  });
});

describe('the payment method on the Limits page', () => {
  it('shows the linked wallets to choose from and saves the chosen one', async () => {
    sent.length = 0;
    const chosen = {
      method: { kind: 'wallet', address: WALLET, chosenAt: '2026-11-09T00:00:00.000Z' },
      linked: { state: 'usable', wallets: [{ address: WALLET, linkedAt: '2026-11-09T00:00:00.000Z' }] },
    };
    answers = {
      'own.paymentMethod.get': { ok: true, data: { method: null, linked: chosen.linked } },
      'own.paymentMethod.set': { ok: true, data: chosen },
    };
    const host = await mount(<PaymentMethod agent={AGENT} />);
    await vi.waitFor(() => expect(host.querySelector('select')).not.toBeNull());
    expect(host.querySelector('[data-testid="payment-method"]')?.textContent).toContain('No payment method chosen');
    const select = host.querySelector('select')!;
    await act(async () => {
      select.value = WALLET;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => {
      host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await vi.waitFor(() => expect(host.textContent).toContain('Payment method saved.'));
    expect(sent.find((s) => s.procedure === 'own.paymentMethod.set')?.input).toEqual({ id: AGENT.id, address: WALLET });
    expect(host.querySelector('[data-testid="payment-method"] [title]')?.getAttribute('title')).toBe(WALLET);
  });

  it('identity unread is said as unread, never as "no wallet"', async () => {
    answers = { 'own.paymentMethod.get': { ok: true, data: { method: null, linked: { state: 'unread' } } } };
    const host = await mount(<PaymentMethod agent={AGENT} />);
    await vi.waitFor(() => expect(host.textContent).toContain('Your linked wallets could not be read just now'));
    expect(host.textContent).not.toContain('No wallet linked.');
  });
});
