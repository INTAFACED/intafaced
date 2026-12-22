// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VenueMarket } from '../../venue-api';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { TestSessionProvider } from '../../../session';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { MarginStep } from './MarginStep';
import { MarketMarginStep } from './MarketMarginStep';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const ASOF = '2026-12-22T00:00:00Z';
const run = vi.fn();
const leverageChange = vi.fn();
const marketMargin = vi.fn();
const watched = vi.fn();
const SENT = { kind: 'outcome', outcome: { definite: true, accepted: true, order: null }, reused: false, clientOrderId: null, nonce: '1' };

let page: HTMLDivElement;
let root: Root;
let market: VenueMarket;

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date(ASOF), toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  const recorded = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
  const perp = recorded.markets.find((m) => m.kind === 'perpetual')!;
  market = {
    ...perp,
    symbol: 'TEST-PERP',
    maxLeverageBps: 400_000,
    marginAccount: { known: true, value: { name: 'TEST margin', collateralAsset: 'USDC', marginMode: 'isolated' } },
  } as VenueMarket;
  run.mockReset().mockResolvedValue(SENT);
  page = document.createElement('div');
  document.body.append(page);
  root = createRoot(page);
});
afterEach(() => {
  act(() => root.unmount());
  page.remove();
  vi.useRealTimers();
});

const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const show = async (step: ReactNode) => {
  act(() =>
    root.render(
      <TestSessionProvider value={{ userId: 'u-1', api: {} }}>
        <TestVenueProvider
          owner={OWNER}
          api={{ leverageChange, marketMargin }}
          read={(_load: unknown, key: string | null) => {
            watched(key);
            return {
              data: key?.startsWith('mm:')
                ? { asOf: ASOF, value: { free: '50', locked: '0', total: '50' } }
                : key?.startsWith('lev:')
                  ? { asOf: ASOF, value: { leverageBps: 100_000, marginMode: market.marginModes[0] } }
                  : null,
              failure: null,
              reload: vi.fn(),
            };
          }}
        >
          {step}
        </TestVenueProvider>
      </TestSessionProvider>,
    ),
  );
  await pass(10);
};
const press = async (name: string) => {
  const button = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
  if (!button) throw new Error(`no "${name}" button`);
  await act(async () => button.click());
  await pass(10);
};
const type = (label: string, value: string) =>
  act(() => {
    const input = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
const words = (testId: string) => document.querySelector(`[data-testid="${testId}"]`)?.textContent ?? null;

describe('a leverage setting', () => {
  const change = (positionSize: string, difference = '62.62') =>
    leverageChange.mockReset().mockResolvedValue({
      ok: true,
      data: { asOf: ASOF, value: { positionSize, marginNow: '62.62', marginAfter: '125.24', difference, leverageBps: 50_000 } },
    });
  const step = (held: boolean) => (
    <MarginStep
      market={market}
      owner={OWNER}
      run={run}
      disabled={false}
      held={held}
      draft={{ times: '5', mode: null }}
      onDraft={vi.fn()}
      round={0}
    />
  );

  // Catches: margin of an open position moved on one press, with no figure shown first.
  it('on an open position shows what margin moves, and sends only on Confirm', async () => {
    change('0.01');
    await show(step(true));
    await press('Sign this leverage setting');
    expect(run).not.toHaveBeenCalled();
    expect(words('leverage-review')).toContain('125.24');
    expect(words('leverage-review-moves')).toBe('Taken from your free balance: 62.62');
    await pass(700);
    await press('Confirm leverage');
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatchObject({ kind: 'update_leverage', symbol: 'TEST-PERP', leverageBps: 50_000 });
  });

  // Catches: a review in front of a setting that moves nothing, which teaches people to confirm without reading.
  it('with no position open moves no money, so it goes at one press', async () => {
    change('0', '0');
    await show(step(false));
    await press('Sign this leverage setting');
    expect(run).toHaveBeenCalledTimes(1);
    expect(words('leverage-review')).toBeNull();
  });

  // Catches: a question about moving a position's margin asked every minute with no position open, which the venue refuses each time.
  it('watches what a change would move only while a position is open', async () => {
    const asked = () => watched.mock.calls.some(([key]) => String(key).startsWith('levchg:'));
    watched.mockReset();
    await show(step(false));
    expect(asked()).toBe(false);
    await show(step(true));
    expect(asked()).toBe(true);
  });

  // Catches: a setting signed at once because the desk had not yet read the position the venue holds.
  it('is still reviewed when only the venue knows of the position', async () => {
    change('0.01');
    await show(step(false));
    await press('Sign this leverage setting');
    expect(run).not.toHaveBeenCalled();
    expect(words('leverage-review')).not.toBeNull();
  });

  // Catches: a refused leverage change that looks like nothing happened, because the answer lands under the ticket's fold at 1440 by 900; the text is on the page, so a test that reads it passes.
  it('brings the answer to a leverage change into view on a computer, and once only', async () => {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    change('0', '0');
    run.mockResolvedValue({ kind: 'rejected' });
    await show(step(false));
    expect(scrolled).not.toHaveBeenCalled();
    await press('Sign this leverage setting');
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect((scrolled.mock.contexts[0] as HTMLElement).textContent).toBe(words('venue-leverage-answer'));
    expect(words('venue-leverage-answer')).not.toBe('');
    await pass(31_000);
    expect(scrolled).toHaveBeenCalledTimes(1);
  });

  // Catches: a leverage change signed on figures from an older position, or on none because the venue did not answer.
  it('is shown again when the position changed since, and sends nothing when the venue cannot be read', async () => {
    change('0.01');
    await show(step(true));
    await press('Sign this leverage setting');
    change('0.02', '99');
    await pass(700);
    await press('Confirm leverage');
    expect(run).not.toHaveBeenCalled();
    expect(words('send-review-changed')).not.toBeNull();
    expect(words('leverage-review-moves')).toContain('99');
    leverageChange.mockResolvedValue({ ok: false, reason: 'unreachable', message: 'TEST down' });
    await pass(700);
    await press('Confirm leverage');
    expect(run).not.toHaveBeenCalled();
    expect(words('send-review-problem')).toContain('nothing was sent');
  });

  // Catches: a leverage setting signed with nobody pressing, because the position closed while its review stood open and a setting that moves nothing goes without one.
  it('left open while the position closes, it shows that and still waits for Confirm', async () => {
    change('0.01');
    await show(step(true));
    await press('Sign this leverage setting');
    change('0', '0');
    await pass(31_000);
    expect(run).not.toHaveBeenCalled();
    expect(words('send-review-changed')).not.toBeNull();
    expect(words('leverage-review-moves')).toBe('No margin moves.');
    await pass(700);
    await press('Confirm leverage');
    expect(run).toHaveBeenCalledTimes(1);
  });

  // Catches: a review with an empty line, or a made-up figure, where the venue gives no margin.
  it('says when the venue states no figures for an open position', async () => {
    leverageChange.mockReset().mockResolvedValue({ ok: false, reason: 'refused', code: 'trade.venue.not_offered', message: 'TEST' });
    await show(step(true));
    await press('Sign this leverage setting');
    expect(run).not.toHaveBeenCalled();
    expect(words('leverage-review-moves')).toContain('doesn’t say how the change moves the margin');
  });
});

describe('a move into or out of a market’s own margin', () => {
  const free = (amount: string) =>
    marketMargin.mockReset().mockResolvedValue({ ok: true, data: { asOf: ASOF, value: { free: amount, locked: '0', total: amount } } });
  const step = () => <MarketMarginStep market={market} owner={OWNER} run={run} />;

  // Catches: money moved between accounts on one press.
  it('names the amount and both accounts, and moves it once, on Confirm', async () => {
    free('50');
    await show(step());
    type('Amount to move (USDC)', '20');
    await press('Sign a move into this market’s margin');
    expect(run).not.toHaveBeenCalled();
    expect(words('market-margin-review')).toContain('Your main account');
    expect(words('market-margin-review')).toContain('20 USDC');
    await pass(700);
    await press('Confirm move');
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatchObject({ kind: 'market_margin_transfer', direction: 'into_market', amount: '20' });
  });

  // Catches: an edited amount sent under the key of the one declined before it.
  it('a declined move keeps its key for the same amount only', async () => {
    free('50');
    run.mockResolvedValue({ kind: 'rejected' });
    await show(step());
    const move = async (amount: string) => {
      type('Amount to move (USDC)', amount);
      await press('Sign a move into this market’s margin');
      await pass(700);
      await press('Confirm move');
      return (run.mock.calls.at(-1)![0] as { moveKey: string }).moveKey;
    };
    const first = await move('20');
    expect(await move('20')).toBe(first);
    expect(await move('30')).not.toBe(first);
  });

  // Catches: margin taken out that a position has come to need while the review was open.
  it('refuses to move out more than is free by the time it is confirmed', async () => {
    free('50');
    await show(step());
    type('Amount to move (USDC)', '40');
    await press('Sign a move back to your main account');
    free('10');
    await pass(700);
    await press('Confirm move');
    expect(run).not.toHaveBeenCalled();
    expect(words('send-review-problem')).toContain('Only 10 USDC is free');
  });
});
