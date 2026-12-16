// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestPolledProvider, TestWalletProvider } from '../../protocol';
import { TestSessionProvider } from '../../session';
import type { ValuationPrices } from '@intafaced/contracts/valuation-prices';
import type { VenueUp } from '../../trade';
import { StandingFigure, StandingScope, StandingSpendable, useHomeSpendable, useHomeValuationUnavailable } from './HomeStanding';
import PayYourself from './PayYourself';

const OWNER = '0x1111111111111111111111111111111111111111';
const SUMMARY = {
  payIn: { unset: true },
  partnerFee: null,
  realised: { since: '2026-12-01T00:00:00.000Z', asOf: '2026-12-04T00:00:00.000Z', amount: '10', owner: OWNER },
  moves: [],
  credits: [],
  rule: null,
};
const rest = vi.fn(async () => ({ ok: false, reason: 'unavailable', message: 'TEST' }));
const call = vi.fn(async () => ({ ok: true, data: {} }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

const render = (partner: unknown, venue: unknown) =>
  act(async () =>
    root.render(
      <TestSessionProvider value={{ api: { rest, call }, userId: 'u1' }}>
        <TestWalletProvider value={{ sign: async () => ({ status: 'rejected' }) }}>
          <TestPolledProvider value={() => ({ data: SUMMARY as never, failure: null, reload: () => {} })}>
            <PayYourself
              owner={OWNER}
              status={{ venue: { displayName: 'TEST venue' } } as never}
              partner={partner as never}
              venue={venue as never}
              wallet={{ data: { ok: false } } as never}
            />
          </TestPolledProvider>
        </TestWalletProvider>
      </TestSessionProvider>,
    ),
  );

describe('Spendable now with a source that could not be read', () => {
  it('J-bank-31 #1: shows the partner figure, with the unread wallet named beside it as not counted (#14895)', async () => {
    await render(
      { state: 'read', label: 'TEST partner', asOf: '2026-12-04T00:00:00.000Z', rows: [{ asset: 'USDC', amount: '1000' }] },
      { data: { asOf: '2026-12-04T00:00:00.000Z', rows: [] }, failure: null },
    );
    const spendable = host.querySelector('[data-testid="spendable-now"]');
    expect(spendable, host.innerHTML).not.toBeNull();
    expect(spendable!.querySelector('[data-testid="spendable-total"]')?.textContent).toMatch(/^1,000(\.00)? USD$/);
    expect(spendable!.querySelector('[data-testid="spendable-no-total"]')).toBeNull();
    expect(spendable!.querySelector('[data-testid="spendable-not-counted"]')?.textContent).toBe(
      'Not counted, because it couldn’t be read: Stablecoins in your wallet.',
    );
    expect(spendable!.querySelector('[data-spendable="wallet"]')?.textContent).toContain('Couldn’t be read right now, so not counted.');
  });

  // Catches: the unnamed partner fallback carrying its own "At", so the part reads "At At your partner account".
  it('names an unread partner "At your partner account" once, never "At At" (#15132)', async () => {
    await render({ state: 'unread' }, { data: { asOf: '2026-12-04T00:00:00.000Z', rows: [] }, failure: null });
    const spendable = host.querySelector('[data-testid="spendable-now"]');
    expect(spendable, host.innerHTML).not.toBeNull();
    expect(spendable!.querySelector('[data-spendable="partner"] [data-part-name]')?.textContent).toBe('At your partner account');
    expect(spendable!.querySelector('[data-testid="spendable-not-counted"]')?.textContent).toBe(
      'Not counted, because it couldn’t be read: At your partner account, Stablecoins in your wallet.',
    );
  });

  it('shows the kit’s empty state with its reason when no source could be read', async () => {
    await render({ state: 'unread' }, { data: null, failure: { reason: 'unavailable' } });
    const spendable = host.querySelector('[data-testid="spendable-now"]');
    expect(spendable, host.innerHTML).not.toBeNull();
    expect(spendable!.querySelector('[data-testid="spendable-total"]')).toBeNull();
    const empty = spendable!.querySelector('.lit-empty');
    expect(empty, spendable!.innerHTML).not.toBeNull();
    expect(empty!.querySelector('[data-part="title"]')?.textContent).toBe('No total');
    expect(empty!.textContent).toContain('No source below could be read, so there is nothing to add up.');
  });
});

const PUB: ValuationPrices = {
  published: true,
  test: true,
  source: 'TEST',
  asOf: SUMMARY.realised.asOf,
  prices: [{ asset: 'USDC', usd: '1' }],
};
const UNPUB: ValuationPrices = { published: false, code: 'valuation.prices_unset' };
const V_UP: VenueUp = {
  available: true,
  test: true,
  chainId: 421614,
  venue: { id: 'hl', displayName: 'TEST venue' },
  deposit: null,
} as never;

function Probe({ hidden }: { hidden: boolean }) {
  const s = useHomeSpendable();
  const unavail = useHomeValuationUnavailable();
  return (
    <>
      <b data-p="sp">{s?.total ?? (unavail ? 'view-sources' : 'none')}</b>
      <StandingFigure
        hidden={hidden}
        drawn={{ head: () => 'Total', figure: ({ value }) => <b data-p="tot">${value}</b>, sheet: (l) => l }}
      />
      <div data-p="dr">
        <StandingSpendable hidden={hidden} waiting={<i data-p="wait">w</i>} />
      </div>
    </>
  );
}

describe('Valuation price outages on standing and spendable', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(SUMMARY.realised.asOf));
  });
  afterEach(() => vi.useRealTimers());
  const ok = (data: unknown) => ({ data: data as never, failure: null, reload: () => {} });
  const q = (p: string) => host.querySelector(`[data-p="${p}"]`);
  const draw = (data: ValuationPrices | null, failure: unknown = null, hidden = false, venueFail: unknown = null) =>
    act(async () => {
      root.render(
        <TestSessionProvider value={{ api: { rest, call }, userId: 'u1' }}>
          <TestWalletProvider value={{ status: 'connected', address: OWNER, chainId: 421614 }}>
            <TestPolledProvider
              value={(_l, k) =>
                k === 'standing:prices'
                  ? { data: data as never, failure: failure as never, reload: () => {} }
                  : k.startsWith('assets:venue:')
                    ? {
                        data: {
                          asOf: SUMMARY.realised.asOf,
                          rows: [{ asset: 'USDC', total: '4210', withdrawable: '4210', locked: '0' }],
                          vaults: { read: false, detail: '' },
                          staking: { read: false, detail: '' },
                        } as never,
                        failure: venueFail as never,
                        reload: () => {},
                      }
                    : k.startsWith('assets:withdrawals:')
                      ? ok({ asOf: SUMMARY.realised.asOf, value: [] })
                      : k.startsWith('standing:partner:')
                        ? ok([])
                        : k.startsWith(`${OWNER}:`)
                          ? ok({ ok: true, asOf: SUMMARY.realised.asOf, rows: [{ symbol: 'USDC', amount: '100' }], unread: [] })
                          : ok(SUMMARY)
              }
            >
              <StandingScope status={V_UP}>
                <Probe hidden={hidden} />
              </StandingScope>
            </TestPolledProvider>
          </TestWalletProvider>
        </TestSessionProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

  it('clears hero totals on outage/unpublished while keeping PayYourself source cash openable, drops stale source amounts on failure, and masks cleanly', async () => {
    await draw(null);
    expect([q('wait')?.textContent, q('sp')?.textContent]).toEqual(['w', 'none']);
    await draw(PUB);
    expect([q('tot')?.textContent, q('sp')?.textContent, host.querySelector('[data-testid="spendable-valuation-note"]')]).toEqual([
      '$4310.00',
      '4310',
      null,
    ]);
    await draw(PUB, { ok: false, reason: 'unavailable', message: '503' });
    expect([q('tot'), q('sp')?.textContent]).toEqual([null, 'view-sources']);
    expect(host.querySelector('[data-testid="spendable-valuation-note"]')?.textContent).toContain('1:1 par');
    expect(host.querySelector('[data-testid="spendable-total"]')?.textContent).toBe('4,310 USD');
    await draw(PUB, null, false, { ok: false, reason: 'unavailable', message: '503' });
    expect(host.querySelector('[data-testid="spendable-total"]')?.textContent).toBe('100 USD');
    await draw(PUB);
    expect([q('tot')?.textContent, q('sp')?.textContent, host.querySelector('[data-testid="spendable-valuation-note"]')]).toEqual([
      '$4310.00',
      '4310',
      null,
    ]);
    await draw(UNPUB);
    expect([q('tot'), q('sp')?.textContent]).toEqual([null, 'view-sources']);
    expect(host.querySelector('[data-testid="spendable-valuation-note"]')?.textContent).toContain('independent of portfolio prices');
    await draw(UNPUB, null, true);
    expect(q('dr')?.textContent).toBe('');
    expect(host.innerHTML).not.toMatch(/4,?310|4,?210|data-(total|value)-usd/);
  });
});
