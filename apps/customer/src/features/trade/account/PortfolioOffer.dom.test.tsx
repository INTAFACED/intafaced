// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Portfolio margin on a venue account (J-derivatives-25 #13 #14): the venue's own rule and figures, offered or not as the
// venue says; a venue that reports no rule is named, never filled in with a rule of ours.

const VENUE = 'TEST venue simulator';
const RULE =
  'TEST rule: an account value of more than 10000 USDC, and no open positions, open orders or active TWAP orders before enabling';
const read = (mode: 'standard' | 'portfolio_margin', portfolioMargin: unknown) => ({
  mode,
  spot: [],
  perps: [],
  actions: null,
  portfolioMargin: portfolioMargin as never,
});

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { PortfolioOffer } = await import('./AccountMode');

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
const show = (r: ReturnType<typeof read>) => act(() => root.render(<PortfolioOffer read={r} venue={VENUE} />));
const part = (id: string) => host.querySelector(`[data-testid="${id}"]`);

describe('PortfolioOffer', () => {
  it("offers the mode with the venue's rule and figures, exactly as it reports them", () => {
    show(read('standard', { rule: RULE, minAccountValue: '10000', asset: 'USDC', accountValue: '12000.5', blocking: [], eligible: true }));
    expect(part('portfolio-margin')?.getAttribute('data-state')).toBe('offered');
    expect(part('pm-rule')?.textContent).toBe(`TEST venue simulator’s rule: ${RULE}`);
    expect(part('pm-figures')?.textContent).toBe(
      'TEST venue simulator counts this account’s value at 12000.5 USDC; its rule asks for more than 10000 USDC.',
    );
    expect(part('pm-verdict')?.textContent).toContain('offers portfolio margin on this account now');
  });

  it('names what the venue says holds the account back, in its words', () => {
    show(
      read('standard', {
        rule: RULE,
        minAccountValue: '10000',
        asset: 'USDC',
        accountValue: null,
        blocking: ['1 open position'],
        eligible: false,
      }),
    );
    expect(part('portfolio-margin')?.getAttribute('data-state')).toBe('not-available');
    expect(part('pm-figures')?.textContent).toContain('value at not known');
    expect(part('pm-verdict')?.textContent).toBe(
      'Portfolio margin is not available on this account now: 1 open position, as TEST venue simulator states it.',
    );
  });

  it('hard-codes no rule where the venue reports none, and reads the mode once the account holds it', () => {
    show(read('standard', null));
    expect(part('portfolio-margin')?.getAttribute('data-state')).toBe('unreported');
    expect(part('pm-rule')).toBeNull();
    show(read('portfolio_margin', null));
    expect(part('portfolio-margin')?.getAttribute('data-state')).toBe('current');
  });
});
